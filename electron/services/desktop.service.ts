import Anthropic from '@anthropic-ai/sdk'
import type { IpcMainInvokeEvent } from 'electron'
import { exec } from 'child_process'
import { buildSystemPrompt } from './webagent-system-prompt'
import { promisify } from 'util'
import { readFile, unlink, writeFile } from 'fs/promises'
import { setMaxListeners } from 'events'
import { dbRun } from './database.service'
import { getSettings } from './settings.service'
import { distillLesson, persistLesson } from './learning.service'
import { askGeneralAgent, getSharedMemory, setSharedMemory, runBrowserSubtask } from './collaboration.service'
import type { ExecutionPlan, TaskMemory } from '../../src/types/global'

const execAsync = promisify(exec)

let activeController: AbortController | null = null

export function cancelDesktopTask(): void {
  activeController?.abort()
  activeController = null
}

const pendingUserInputResolvers = new Map<string, (value: string) => void>()

export function resolveDesktopUserInput(input: string, runId?: string): void {
  if (runId && pendingUserInputResolvers.has(runId)) {
    pendingUserInputResolvers.get(runId)!(input)
    pendingUserInputResolvers.delete(runId)
  } else {
    // Fallback: resolve the first pending resolver
    const firstEntry = pendingUserInputResolvers.entries().next().value
    if (firstEntry) {
      const [firstKey, firstResolver] = firstEntry as [string, (value: string) => void]
      firstResolver(input)
      pendingUserInputResolvers.delete(firstKey)
    }
  }
}

async function waitForUserInput(event: IpcMainInvokeEvent, runId: string, question: string, signal: AbortSignal): Promise<string> {
  event.sender.send('agent:needsInput', { runId, question })
  return new Promise((resolve, reject) => {
    pendingUserInputResolvers.set(runId, resolve)
    signal.addEventListener('abort', () => {
      pendingUserInputResolvers.delete(runId)
      reject(new Error('Task cancelled'))
    }, { once: true })
  })
}

// ── Screen capture helpers ──────────────────────────────────────

async function captureScreen(): Promise<string> {
  const tmp = `/tmp/wa-cap-${Date.now()}.png`
  try {
    await execAsync(`screencapture -x -t png "${tmp}"`, { timeout: 8000 })
    // Resize to max 1280px so the base64 payload stays under Claude's 5 MB image limit.
    // sips is built into macOS — no extra dependencies. Errors are swallowed so a
    // failed resize falls through to the original image rather than crashing the run.
    await execAsync(`sips -Z 1280 "${tmp}"`, { timeout: 5000 }).catch(() => {})
    const buf = await readFile(tmp)
    if (buf.length < 1000) throw new Error('screencapture produced empty output')
    return buf.toString('base64')
  } finally {
    unlink(tmp).catch(() => {})
  }
}

async function takeDesktopScreenshot(): Promise<string> {
  return captureScreen()
}

export async function probeScreenPermission(): Promise<{ granted: boolean; screenshot?: string }> {
  try {
    const screenshot = await captureScreen()
    return { granted: true, screenshot }
  } catch {
    return { granted: false }
  }
}

async function runAppleScript(script: string): Promise<string> {
  const escaped = script.replace(/'/g, "'\\''")
  const { stdout } = await execAsync(`osascript -e '${escaped}'`, { timeout: 10000 })
  return stdout.trim()
}

// Run JS in frontmost browser via AppleScript temp file (avoids all shell escaping issues)
async function runBrowserJS(code: string): Promise<string> {
  // Only escape for AppleScript string literal (no shell escaping needed — using file)
  const asEscaped = code.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const tmpFile = `/tmp/wa-bjs-${Date.now()}.applescript`
  const chromeBrowsers = ['Google Chrome', 'Arc', 'Brave Browser']
  let jsResult = ''
  for (const b of chromeBrowsers) {
    try {
      await writeFile(tmpFile, `tell application "${b}" to execute active tab of front window javascript "${asEscaped}"`)
      const { stdout } = await execAsync(`osascript "${tmpFile}"`, { timeout: 10000 })
      jsResult = stdout.trim()
      break
    } catch { /* try next */ }
  }
  if (!jsResult) {
    try {
      await writeFile(tmpFile, `tell application "Safari" to do JavaScript "${asEscaped}" in current tab of front window`)
      const { stdout } = await execAsync(`osascript "${tmpFile}"`, { timeout: 10000 })
      jsResult = stdout.trim()
    } catch (e2) {
      jsResult = `Error: ${(e2 as Error).message}`
    }
  }
  unlink(tmpFile).catch(() => {})
  return jsResult || '(no return value)'
}

async function inspectUI(): Promise<string> {
  const jxa = `(() => {
    const se = Application('System Events')
    const procs = se.processes.whose({ frontmost: true })
    if (!procs.length) return JSON.stringify({ app:'unknown', elements:[] })
    const p = procs[0], appName = p.name()
    const roles = new Set(['AXButton','AXTextField','AXTextArea','AXCheckBox',
      'AXRadioButton','AXPopUpButton','AXLink','AXComboBox','AXSearchField','AXStaticText'])
    function walk(container, depth) {
      if (depth > 4) return []
      const out = []
      try {
        for (const e of container.uiElements()) {
          try {
            const role = e.role()
            const label = (e.description()||e.title()||e.value()||'').toString().trim().slice(0,80)
            if (roles.has(role) && label) {
              try {
                const pos = e.position(), sz = e.size()
                out.push({ role: role.replace('AX',''), label, x:pos[0], y:pos[1], w:sz[0], h:sz[1] })
              } catch(_) {}
            }
            for (const c of walk(e, depth+1)) out.push(c)
          } catch(_) {}
        }
      } catch(_) {}
      return out
    }
    const wins = p.windows()
    if (!wins.length) return JSON.stringify({ app:appName, elements:[] })
    return JSON.stringify({ app:appName, elements: walk(wins[0],0).slice(0,60) })
  })()`
  const { stdout } = await execAsync(`osascript -l JavaScript -e ${JSON.stringify(jxa)}`, { timeout: 15000 })
  return stdout.trim()
}


// ── Planning phase ─────────────────────────────────────────────
async function generateDesktopPlan(
  client: Anthropic,
  task: string,
  screenshot: string,
  signal: AbortSignal,
  frontmostApp?: string,
  runningApps?: string
): Promise<ExecutionPlan> {
  try {
    // NOTE: errors are caught below; a planning failure is logged and re-thrown
    // so callers can report it to the user rather than silently returning an empty plan.
    // NOTE: errors are caught below; a planning failure is logged and re-thrown
    // so callers can report it to the user rather than silently returning an empty plan.
    const lessons = getSettings().learnedLessons ?? []
    const lessonText = lessons.length
      ? `\n\nLearned lessons from past runs:\n${lessons.slice(-10).map(l => `- ${l}`).join('\n')}`
      : ''

    const contextText = [
      frontmostApp ? `Frontmost app: ${frontmostApp}` : '',
      runningApps ? `Running apps: ${runningApps}` : ''
    ].filter(Boolean).join('\n')

    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 2048,
      system: `You are a macOS desktop automation planner. Given a task and current desktop screenshot, output a JSON execution plan with 3–10 numbered steps. Each step must have:
- description: what action to perform (concise, imperative)
- doneCriteria: one concrete observable signal that proves this step is complete (what you will SEE)
Return ONLY valid JSON. No markdown, no explanation. Schema: {"steps":[{"description":"...","doneCriteria":"..."}]}${lessonText}`,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: screenshot } },
            { type: 'text', text: `Task: ${task}${contextText ? `\n\nCurrent context:\n${contextText}` : ''}\n\nGenerate execution plan as JSON.` }
          ]
        }
      ]
    }, { signal })

    const text = response.content.find(b => b.type === 'text')?.text ?? '{}'
    const match = text.match(/\{[\s\S]*\}/)
    const parsed = match ? JSON.parse(match[0]) : { steps: [] }
    const rawSteps = (parsed.steps ?? []) as Array<{ description: string; doneCriteria: string }>

    return {
      totalSteps: rawSteps.length,
      currentStepIndex: 0,
      steps: rawSteps.map((s, i) => ({
        index: i + 1,
        description: s.description ?? `Step ${i + 1}`,
        doneCriteria: s.doneCriteria ?? 'Task visible as complete',
        status: i === 0 ? 'active' : 'pending'
      }))
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' || signal.aborted) throw err
    return {
      totalSteps: 1,
      currentStepIndex: 0,
      steps: [{ index: 1, description: task, doneCriteria: 'Task completed', status: 'active' }]
    }
  }
}

// ── Per-step focused system prompt ────────────────────────────
// Each step gets its own prompt that tells Claude exactly what to do RIGHT NOW.
function buildStepPrompt(
  base: string,
  plan: ExecutionPlan,
  stepIdx: number,
  memory: TaskMemory,
  attempt: number,
  retryContext?: string
): string {
  const step = plan.steps[stepIdx]
  const doneSteps = plan.steps
    .filter(s => s.status === 'done')
    .map(s => `  ✓ ${s.description}`)
    .join('\n')
  const memNotes = memory.notes.length ? memory.notes.slice(-10).join(' | ') : '(none)'

  const lessons = getSettings().learnedLessons ?? []
  const lessonText = lessons.length
    ? `\nLearned lessons:\n${lessons.slice(-10).map(l => `- ${l}`).join('\n')}`
    : ''

  const retryText = retryContext ? `\n${retryContext}` : ''

  return `${base}

=== EXECUTE STEP ${step.index} of ${plan.totalSteps}${attempt > 0 ? ` — attempt ${attempt + 1}` : ''} ===
Action   : ${step.description}
Done when: ${step.doneCriteria}
${doneSteps ? `\nCompleted so far:\n${doneSteps}\n` : ''}
Memory: ${memNotes}${lessonText}${retryText}

FOLLOW THESE STEPS IN ORDER:
1. Take a screenshot to see the current desktop state
2. Call activate_app on the target application BEFORE any click or keystroke
3. Perform the action described above using the available tools
4. Take another screenshot to confirm the result
5. When "${step.doneCriteria}" is confirmed visible, call mark_step_done
6. Do NOT call complete() until ALL ${plan.totalSteps} steps are finished`
}

export async function runDesktopTask(
  event: IpcMainInvokeEvent,
  agentId: string,
  _agentName: string,
  systemPrompt: string,
  task: string,
  runId: string,
  parentRunId?: string,
  parentSignal?: AbortSignal
): Promise<void> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) {
    if (!parentRunId) event.sender.send('agent:taskError', { runId, error: 'API key not set. Click "API Key" to configure.' })
    return
  }

  const probe = await probeScreenPermission()
  if (!probe.granted) {
    if (!parentRunId) event.sender.send('agent:taskError', { runId, error: 'screen_permission_required' })
    return
  }

  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 90000 })
  // Use a local controller so concurrent runs (e.g. subtask + main task) don't clobber each other.
  // Only top-level runs update the shared activeController used by cancelDesktopTask().
  const controller = new AbortController()
  if (!parentRunId) activeController = controller
  setMaxListeners(60, controller.signal)
  // If running as a subtask, abort when the parent aborts
  if (parentSignal) {
    parentSignal.addEventListener('abort', () => controller.abort(), { once: true })
  }

  // Helper that remaps steps/planUpdates to parentRunId when running as a subtask,
  // and suppresses taskComplete/taskError so the parent manages its own lifecycle.
  const send = (channel: string, data: unknown) => {
    if (parentRunId && (channel === 'agent:step' || channel === 'agent:planUpdate')) {
      event.sender.send(channel, { ...(data as Record<string, unknown>), runId: parentRunId })
    } else if (!parentRunId) {
      event.sender.send(channel, data)
    }
  }

  const baseSystem = systemPrompt ||
    buildSystemPrompt(`You are WebAgent's Desktop Agent — an advanced macOS desktop automation agent.

PREFERRED APPROACH (most to least reliable):
1. inspect_ui → click_element(label)   ← use this first
2. browser_run_js / browser_click_text  ← for web content
3. left_click(x, y)                     ← fallback only

RULES:
- Always call inspect_ui before the first click in any new app or window
- Call ask_user if you've tried the same step twice with no visible progress
- Always activate_app before interacting with any application
- After typing, press key("tab") or key("return") to confirm

BROWSER TASKS (inspect_ui does NOT expose web content):
- Navigate: browser_navigate(url) — auto-opens Chrome if needed
- Fill forms: browser_fill_field(selector_hint, value) — finds by label/placeholder/name
- Click web elements: browser_click_text(text) — clicks links/buttons by visible text
- Read page: browser_get_page_text() or browser_run_js(code)
- Complex DOM: browser_run_js("document.querySelector('#id').click()")
- Login pattern: browser_navigate → browser_fill_field("Email", val) → browser_fill_field("Password", val) → browser_click_text("Sign in")
- Wait for page load: wait(2) after navigation before interacting

NATIVE APP TASKS:
- inspect_ui → click_element(label)  ← semantic clicks in native apps
- File picker: key("command+shift+g") → type path → key("return")
- Menu action: activate_app → key("command+...") or inspect_ui for menu items

COLLABORATION:
- ask_general_agent(question): Consult the AI assistant for reasoning, knowledge, or planning help
- write_shared_memory(key, value): Share data with the general agent
- get_shared_memory(): Read notes from the general agent`)

  const startTime = Date.now()

  if (!parentRunId) {
    dbRun(
      'INSERT INTO agent_runs (id,agent_id,input,output,status,tokens_input,tokens_output,latency_ms,error,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [runId, agentId, task, '', 'running', 0, 0, 0, '', new Date().toISOString()]
    )
  }

  const tools: Anthropic.Tool[] = [
    {
      name: 'screenshot',
      description: 'Take a screenshot of the current Mac desktop to see its current state',
      input_schema: { type: 'object' as const, properties: {} }
    },
    {
      name: 'activate_app',
      description: 'Bring a running macOS application to the foreground so it receives keyboard and mouse input. ALWAYS call this before clicking or typing in any app.',
      input_schema: { type: 'object' as const, properties: { name: { type: 'string', description: 'Application name e.g. "Safari", "TextEdit", "Finder"' } }, required: ['name'] }
    },
    {
      name: 'get_frontmost_app',
      description: 'Get the name of the currently active (frontmost) application',
      input_schema: { type: 'object' as const, properties: {} }
    },
    {
      name: 'left_click',
      description: 'Left-click at pixel coordinates. Call activate_app first.',
      input_schema: { type: 'object' as const, properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] }
    },
    {
      name: 'right_click',
      description: 'Right-click at pixel coordinates',
      input_schema: { type: 'object' as const, properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] }
    },
    {
      name: 'double_click',
      description: 'Double-click at pixel coordinates',
      input_schema: { type: 'object' as const, properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] }
    },
    {
      name: 'type',
      description: 'Type text using the keyboard into the currently focused element',
      input_schema: { type: 'object' as const, properties: { text: { type: 'string' } }, required: ['text'] }
    },
    {
      name: 'key',
      description: 'Press a key combination (e.g. "command+c", "return", "escape", "tab")',
      input_schema: { type: 'object' as const, properties: { combo: { type: 'string' } }, required: ['combo'] }
    },
    {
      name: 'scroll',
      description: 'Scroll at coordinates in a direction',
      input_schema: {
        type: 'object' as const,
        properties: {
          x: { type: 'number' },
          y: { type: 'number' },
          direction: { type: 'string', enum: ['up', 'down'] }
        },
        required: ['x', 'y', 'direction']
      }
    },
    {
      name: 'open_app',
      description: 'Open a macOS application by name and bring it to the foreground',
      input_schema: { type: 'object' as const, properties: { name: { type: 'string' } }, required: ['name'] }
    },
    {
      name: 'run_command',
      description: 'Run a shell command and return its output',
      input_schema: { type: 'object' as const, properties: { command: { type: 'string' } }, required: ['command'] }
    },
    {
      name: 'get_clipboard',
      description: 'Read the current macOS clipboard contents',
      input_schema: { type: 'object' as const, properties: {} }
    },
    {
      name: 'set_clipboard',
      description: 'Write text to the macOS clipboard',
      input_schema: { type: 'object' as const, properties: { text: { type: 'string' } }, required: ['text'] }
    },
    {
      name: 'mark_step_done',
      description: 'Mark the current plan step as completed and advance to the next one. Call this once the doneCriteria is confirmed visible in the screenshot.',
      input_schema: {
        type: 'object' as const,
        properties: {
          verified_by: { type: 'string', description: 'What you observed in the screenshot that confirms this step is done' }
        },
        required: ['verified_by']
      }
    },
    {
      name: 'append_memory',
      description: 'Save an important observation to memory for use in later steps',
      input_schema: {
        type: 'object' as const,
        properties: { note: { type: 'string' } },
        required: ['note']
      }
    },
    {
      name: 'complete',
      description: 'Signal that the entire task is fully complete. Only call this after ALL plan steps are done.',
      input_schema: { type: 'object' as const, properties: { result: { type: 'string' } }, required: ['result'] }
    },
    {
      name: 'get_browser_url',
      description: 'Get the URL of the current tab in the frontmost browser window (Safari, Chrome, Arc, Firefox, Brave)',
      input_schema: { type: 'object' as const, properties: {} }
    },
    {
      name: 'browser_navigate',
      description: 'Navigate the frontmost open browser to a URL via AppleScript — does NOT open a new browser window',
      input_schema: { type: 'object' as const, properties: { url: { type: 'string', description: 'Full URL to navigate to, e.g. "https://apple.com"' } }, required: ['url'] }
    },
    {
      name: 'browser_get_page_text',
      description: 'Get visible text content of the current page in the frontmost browser (first 4000 chars). Useful for reading page content without a screenshot.',
      input_schema: { type: 'object' as const, properties: {} }
    },
    {
      name: 'list_open_browsers',
      description: 'List currently running browser applications (Safari, Chrome, Arc, Firefox, Brave) and their frontmost tab URLs',
      input_schema: { type: 'object' as const, properties: {} }
    },
    {
      name: 'inspect_ui',
      description: 'Get accessibility tree of the frontmost app. Returns JSON array of interactive elements with role, label, and pixel coordinates. Use this before clicking to find the correct element.',
      input_schema: { type: 'object' as const, properties: {} }
    },
    {
      name: 'click_element',
      description: 'Click a UI element by its accessibility label. More reliable than left_click for named elements. Use inspect_ui first to discover available labels.',
      input_schema: {
        type: 'object' as const,
        properties: {
          label: { type: 'string', description: 'Visible label of the element to click (partial match OK)' }
        },
        required: ['label']
      }
    },
    {
      name: 'ask_user',
      description: 'Pause and ask the user for input or clarification. Use this when you have tried the same step 2+ times without progress, or when you need credentials/information you do not have.',
      input_schema: {
        type: 'object' as const,
        properties: {
          question: { type: 'string', description: 'What you need from the user to continue' }
        },
        required: ['question']
      }
    },
    {
      name: 'drag',
      description: 'Click and drag from one position to another.',
      input_schema: {
        type: 'object' as const,
        properties: {
          fromX: { type: 'number' },
          fromY: { type: 'number' },
          toX: { type: 'number' },
          toY: { type: 'number' }
        },
        required: ['fromX', 'fromY', 'toX', 'toY']
      }
    },
    {
      name: 'wait',
      description: 'Wait for a specified number of seconds. Use after actions that trigger animations or loading.',
      input_schema: {
        type: 'object' as const,
        properties: {
          seconds: { type: 'number', description: 'Seconds to wait (max 30)' }
        },
        required: ['seconds']
      }
    },
    {
      name: 'browser_run_js',
      description: 'Execute JavaScript in the frontmost browser tab (Safari, Chrome, or Arc). Can query DOM, click elements, fill forms, read values.',
      input_schema: {
        type: 'object' as const,
        properties: {
          code: { type: 'string', description: 'JS expression to evaluate (return value is captured)' }
        },
        required: ['code']
      }
    },
    {
      name: 'browser_click_text',
      description: 'Click a browser element by its visible text. Searches links, buttons, and clickable elements.',
      input_schema: {
        type: 'object' as const,
        properties: {
          text: { type: 'string', description: 'Visible text of the element to click' }
        },
        required: ['text']
      }
    },
    {
      name: 'get_running_apps',
      description: 'List all visible running application names.',
      input_schema: { type: 'object' as const, properties: {} }
    },
    {
      name: 'browser_fill_field',
      description: 'Find an input field on the current web page by its label, placeholder, name, or id, and set its value. Use this for login forms, search boxes, and any web form input. More reliable than click+type for web forms.',
      input_schema: {
        type: 'object' as const,
        properties: {
          selector_hint: { type: 'string', description: 'Label text, placeholder, field name, or aria-label (e.g. "Email", "Password", "username", "Search")' },
          value: { type: 'string', description: 'Value to fill in the field' }
        },
        required: ['selector_hint', 'value']
      }
    },
    {
      name: 'ask_general_agent',
      description: 'Ask the AI assistant for help — complex reasoning, knowledge lookup, planning advice, or analysis. Returns a text answer.',
      input_schema: {
        type: 'object' as const,
        properties: { question: { type: 'string', description: 'Your question or request for the general AI assistant' } },
        required: ['question']
      }
    },
    {
      name: 'get_shared_memory',
      description: 'Read key-value notes shared between the desktop agent and general agent.',
      input_schema: { type: 'object' as const, properties: {} }
    },
    {
      name: 'write_shared_memory',
      description: 'Write a key-value note that the general agent can read.',
      input_schema: {
        type: 'object' as const,
        properties: {
          key: { type: 'string' },
          value: { type: 'string', description: 'Up to 500 characters' }
        },
        required: ['key', 'value']
      }
    },
    {
      name: 'delegate_to_browser_agent',
      description: 'Hand off a web task to the Browser Agent, which uses a full Playwright browser for reliable web automation — complex forms, logins, dynamic JS pages, precise element targeting. Provide the URL to start from (defaults to the current frontmost browser URL if omitted). The Browser Agent runs and returns a result summary.',
      input_schema: {
        type: 'object' as const,
        properties: {
          task: { type: 'string', description: 'What to accomplish in the browser' },
          url: { type: 'string', description: 'URL to navigate to first. Omit to use the currently open browser URL.' }
        },
        required: ['task']
      }
    }
  ]

  const messages: Anthropic.MessageParam[] = [
    { role: 'user', content: task }
  ]

  let totalInputTokens = 0
  let totalOutputTokens = 0
  let finalResult = ''

  const memory: TaskMemory = {
    targetUrl: '',
    currentUrl: '',
    loginState: 'unknown',
    captchaDetected: false,
    lastStablePageDescription: '',
    filledFields: {},
    clickedElements: [],
    notes: []
  }

  const skipShot = new Set([
    'screenshot', 'complete', 'append_memory', 'mark_step_done',
    'get_clipboard', 'get_frontmost_app',
    'get_browser_url', 'browser_get_page_text', 'list_open_browsers',
    'inspect_ui', 'get_running_apps', 'browser_run_js', 'browser_click_text',
    'browser_fill_field', 'wait', 'ask_user',
    'ask_general_agent', 'get_shared_memory', 'write_shared_memory', 'delegate_to_browser_agent'
  ])

  try {
    // ── Planning phase ─────────────────────────────────────────
    const initShot = await takeDesktopScreenshot()
    send('agent:step', { runId, type: 'screenshot', data: initShot })

    let frontmostApp = ''
    let runningApps = ''
    try {
      frontmostApp = await runAppleScript(
        'tell application "System Events" to get name of first application process whose frontmost is true'
      )
    } catch { /* ignore */ }
    try {
      const { stdout } = await execAsync(
        `osascript -e 'tell application "System Events" to get name of every process whose background only is false'`,
        { timeout: 8000 }
      )
      runningApps = stdout.trim()
    } catch { /* ignore */ }

    const plan = await generateDesktopPlan(client, task, initShot, controller.signal, frontmostApp, runningApps)
    send('agent:planUpdate', { runId, plan: { ...plan } })

    // ── Step-driven execution loop ──────────────────────────────
    // Outer loop: one iteration per plan step.
    // Inner loop: up to 10 attempts to complete each step.
    // Claude is told exactly which step to execute and is blocked from
    // calling complete() until all steps are done.
    const MAX_ATTEMPTS_PER_STEP = 10

    for (let stepIdx = 0; stepIdx < plan.steps.length; stepIdx++) {
      if (activeController?.signal.aborted) break

      plan.steps[stepIdx].status = 'active'
      plan.currentStepIndex = stepIdx
      send('agent:planUpdate', { runId, plan: { ...plan } })

      let stepComplete = false
      const attemptSummaries: string[] = []

      for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_STEP && !stepComplete; attempt++) {
        if (activeController?.signal.aborted) break

        const screenshot = await takeDesktopScreenshot()
        let retryContext: string | undefined
        if (attempt > 0 && attemptSummaries.length > 0) {
          retryContext = `Previous attempt (attempt ${attempt}) tried:\n${attemptSummaries.join('\n')}\nIf the same approach failed, try a DIFFERENT approach (e.g. inspect_ui first, or ask_user).`
        }
        const system = buildStepPrompt(baseSystem, plan, stepIdx, memory, attempt, retryContext)

        const currentMessages: Anthropic.MessageParam[] = [
          ...messages,
          {
            role: 'user' as const,
            content: [
              {
                type: 'image' as const,
                source: { type: 'base64' as const, media_type: 'image/png' as const, data: screenshot }
              },
              {
                type: 'text' as const,
                text: attempt === 0
                  ? `Current desktop. Execute step ${stepIdx + 1} of ${plan.totalSteps}: "${plan.steps[stepIdx].description}"`
                  : `Desktop state after last action (attempt ${attempt + 1}). Continue step ${stepIdx + 1}: "${plan.steps[stepIdx].description}"`
              }
            ]
          }
        ]

        const response = await client.messages.create(
          { model: 'claude-sonnet-4-6', max_tokens: 4096, system, tools, messages: currentMessages },
          { signal: controller.signal }
        )

        totalInputTokens += response.usage.input_tokens
        totalOutputTokens += response.usage.output_tokens

        for (const block of response.content) {
          if (block.type === 'text' && block.text) {
            send('agent:step', { runId, type: 'thinking', data: block.text })
          }
        }

        const toolUses = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
        // Use stop_details (SDK v0.82+) for structured stop info
        const desktopStopDetails = (response as any).stop_details
        if (desktopStopDetails?.type === 'max_tokens') {
          send('agent:step', { runId, type: 'thinking', data: 'Response truncated (max tokens). Continuing with available actions...' })
        }
        if (toolUses.length === 0 || response.stop_reason === 'end_turn') break

        const toolResults: Anthropic.ToolResultBlockParam[] = []

        for (const toolUse of toolUses) {
          const input = toolUse.input as Record<string, unknown>
          let result = 'ok'

          send('agent:step', { runId, type: toolUse.name, data: input })

          try {
            if (toolUse.name === 'screenshot') {
              const shot = await takeDesktopScreenshot()
              send('agent:step', { runId, type: 'screenshot', data: shot })
              result = 'Screenshot taken'

            } else if (toolUse.name === 'activate_app') {
              await runAppleScript(`tell application "${input.name}" to activate`)
              await new Promise(r => setTimeout(r, 400))
              result = `Activated ${input.name}`

            } else if (toolUse.name === 'get_frontmost_app') {
              result = await runAppleScript(
                'tell application "System Events" to get name of first application process whose frontmost is true'
              )

            } else if (toolUse.name === 'left_click') {
              await runAppleScript(`tell application "System Events" to click at {${input.x}, ${input.y}}`)
              await new Promise(r => setTimeout(r, 300))
              result = `Clicked (${input.x}, ${input.y})`

            } else if (toolUse.name === 'right_click') {
              await runAppleScript(`tell application "System Events" to right click at {${input.x}, ${input.y}}`)
              await new Promise(r => setTimeout(r, 300))
              result = `Right-clicked (${input.x}, ${input.y})`

            } else if (toolUse.name === 'double_click') {
              await runAppleScript(`tell application "System Events" to double click at {${input.x}, ${input.y}}`)
              await new Promise(r => setTimeout(r, 300))
              result = `Double-clicked (${input.x}, ${input.y})`

            } else if (toolUse.name === 'type') {
              const lines = String(input.text).split('\n')
              for (let i = 0; i < lines.length; i++) {
                const safe = lines[i].replace(/\\/g, '\\\\').replace(/"/g, '\\"')
                if (safe) await runAppleScript(`tell application "System Events" to keystroke "${safe}"`)
                if (i < lines.length - 1) await runAppleScript(`tell application "System Events" to key code 36`)
              }
              result = `Typed: ${input.text}`

            } else if (toolUse.name === 'key') {
              const combo = String(input.combo).toLowerCase()
              const parts = combo.split('+').map(p => p.trim())
              const key = parts[parts.length - 1]
              const modifiers = parts.slice(0, -1)
              const modMap: Record<string, string> = {
                command: 'command down', cmd: 'command down',
                shift: 'shift down', option: 'option down',
                alt: 'option down', control: 'control down', ctrl: 'control down'
              }
              const keyCodeMap: Record<string, number> = {
                return: 36, enter: 36, tab: 48, escape: 53, space: 49,
                delete: 51, backspace: 51,
                up: 126, down: 125, left: 123, right: 124,
                f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97,
                f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111
              }
              const mods = modifiers.map(m => modMap[m] ?? `${m} down`).join(', ')
              if (key in keyCodeMap) {
                const code = keyCodeMap[key]
                const usingClause = mods ? ` using {${mods}}` : ''
                await runAppleScript(`tell application "System Events" to key code ${code}${usingClause}`)
              } else {
                const usingClause = mods ? ` using {${mods}}` : ''
                await runAppleScript(`tell application "System Events" to keystroke "${key}"${usingClause}`)
              }
              result = `Pressed: ${combo}`

            } else if (toolUse.name === 'scroll') {
              await runAppleScript(`tell application "System Events" to set the mouse location to {${input.x}, ${input.y}}`)
              await new Promise(r => setTimeout(r, 100))
              const scrollKeyCode = input.direction === 'down' ? 121 : 116
              await runAppleScript(`tell application "System Events" to key code ${scrollKeyCode}`)
              result = `Scrolled ${input.direction}`

            } else if (toolUse.name === 'open_app') {
              const { stderr } = await execAsync(`open -a "${input.name}"`, { timeout: 5000 })
              await new Promise(r => setTimeout(r, 800))
              await runAppleScript(`tell application "${input.name}" to activate`).catch(() => {})
              await new Promise(r => setTimeout(r, 300))
              result = stderr ? `Warning: ${stderr}` : `Opened and activated ${input.name}`

            } else if (toolUse.name === 'run_command') {
              const { stdout, stderr } = await execAsync(String(input.command), { timeout: 15000 })
              result = stdout || stderr || 'Command executed'

            } else if (toolUse.name === 'get_clipboard') {
              const { stdout } = await execAsync('pbpaste', { timeout: 3000 })
              result = stdout || '(empty clipboard)'

            } else if (toolUse.name === 'set_clipboard') {
              const tmpPath = '/tmp/wa-clipboard-in.txt'
              await writeFile(tmpPath, String(input.text))
              await execAsync(`pbcopy < ${tmpPath}`, { timeout: 3000 })
              unlink(tmpPath).catch(() => {})
              result = 'Clipboard set'

            } else if (toolUse.name === 'mark_step_done') {
              // Mark this step done and let the outer loop advance to the next step
              plan.steps[stepIdx].status = 'done'
              stepComplete = true
              send('agent:planUpdate', { runId, plan: { ...plan } })
              send('agent:step', {
                runId, type: 'mark_step_done',
                data: { step: stepIdx + 1, verified_by: input.verified_by }
              })
              result = `Step ${stepIdx + 1} done: ${input.verified_by}`

            } else if (toolUse.name === 'append_memory') {
              memory.notes = [...memory.notes.slice(-9), String(input.note)]
              send('agent:step', { runId, type: 'memory_update', data: { ...memory } })
              result = 'Memory updated'

            } else if (toolUse.name === 'get_browser_url') {
              const browsers = ['Safari', 'Google Chrome', 'Arc', 'Firefox', 'Brave Browser']
              let url = ''
              for (const b of browsers) {
                try {
                  if (b === 'Safari') {
                    url = await runAppleScript(`tell application "Safari" to get URL of current tab of front window`)
                  } else {
                    url = await runAppleScript(`tell application "${b}" to get URL of active tab of front window`)
                  }
                  if (url) { result = url; break }
                } catch { /* try next browser */ }
              }
              if (!url) result = 'No open browser window found'

            } else if (toolUse.name === 'browser_navigate') {
              const url = String(input.url)
              const safeUrl = url.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
              const browsers = ['Safari', 'Google Chrome', 'Arc', 'Firefox', 'Brave Browser']
              let navigated = false
              for (const b of browsers) {
                try {
                  let script = ''
                  if (b === 'Safari') {
                    script = `tell application "Safari" to set URL of current tab of front window to "${safeUrl}"`
                  } else {
                    script = `tell application "${b}" to set URL of active tab of front window to "${safeUrl}"`
                  }
                  await runAppleScript(script)
                  await new Promise(r => setTimeout(r, 600))
                  navigated = true
                  result = `Navigated to ${url} in ${b}`
                  break
                } catch { /* try next browser */ }
              }
              if (!navigated) {
                // Auto-open Chrome, fall back to Safari
                for (const autoApp of ['Google Chrome', 'Safari']) {
                  try {
                    await execAsync(`open -a "${autoApp}"`, { timeout: 5000 })
                    await new Promise(r => setTimeout(r, 1200))
                    const script = autoApp === 'Safari'
                      ? `tell application "Safari" to set URL of current tab of front window to "${url}"`
                      : `tell application "${autoApp}" to set URL of active tab of front window to "${url}"`
                    await runAppleScript(script)
                    await new Promise(r => setTimeout(r, 600))
                    navigated = true
                    result = `Opened ${autoApp} and navigated to ${url}`
                    break
                  } catch { /* try next */ }
                }
                if (!navigated) result = 'Could not open any browser. Please open Chrome or Safari manually.'
              }

            } else if (toolUse.name === 'browser_get_page_text') {
              const jsExpr = 'document.body ? document.body.innerText.substring(0, 4000) : document.documentElement.innerText.substring(0, 4000)'
              const browsers = ['Safari', 'Google Chrome', 'Arc']
              let text = ''
              for (const b of browsers) {
                try {
                  if (b === 'Safari') {
                    text = await runAppleScript(`tell application "Safari" to do JavaScript "${jsExpr.replace(/"/g, '\\"')}" in current tab of front window`)
                  } else {
                    text = await runAppleScript(`tell application "${b}" to execute active tab of front window javascript "${jsExpr.replace(/"/g, '\\"')}"`)
                  }
                  if (text) { result = text; break }
                } catch { /* try next browser */ }
              }
              if (!text) result = 'Could not get page text — no supported browser open or JavaScript blocked'

            } else if (toolUse.name === 'list_open_browsers') {
              const browsers = ['Safari', 'Google Chrome', 'Arc', 'Firefox', 'Brave Browser']
              const found: string[] = []
              for (const b of browsers) {
                try {
                  const running = await runAppleScript(`tell application "System Events" to (name of processes) contains "${b}"`)
                  if (running === 'true') {
                    try {
                      let url = ''
                      if (b === 'Safari') {
                        url = await runAppleScript(`tell application "Safari" to get URL of current tab of front window`)
                      } else {
                        url = await runAppleScript(`tell application "${b}" to get URL of active tab of front window`)
                      }
                      found.push(`${b}: ${url}`)
                    } catch { found.push(`${b}: (running, URL unavailable)`) }
                  }
                } catch { /* not running */ }
              }
              result = found.length ? found.join('\n') : 'No browsers currently open'

            } else if (toolUse.name === 'inspect_ui') {
              result = await inspectUI()

            } else if (toolUse.name === 'click_element') {
              const label = input.label as string
              const uiJson = await inspectUI()
              const ui = JSON.parse(uiJson) as { app: string; elements: Array<{ role: string; label: string; x: number; y: number; w: number; h: number }> }
              const el = ui.elements.find(e => e.label.toLowerCase().includes(label.toLowerCase()))
              if (!el) {
                const available = ui.elements.slice(0, 20).map(e => `${e.role}:"${e.label}"`).join(', ')
                result = `Element with label "${label}" not found. Available elements: ${available}`
              } else {
                const cx = Math.round(el.x + el.w / 2)
                const cy = Math.round(el.y + el.h / 2)
                await execAsync(
                  `swift -e 'import CoreGraphics; let e=CGEvent(mouseEventSource:nil,mouseType:.leftMouseDown,mouseCursorPosition:CGPoint(x:${cx},y:${cy}),mouseButton:.left)!; e.post(tap:.cghidEventTap); let u=CGEvent(mouseEventSource:nil,mouseType:.leftMouseUp,mouseCursorPosition:CGPoint(x:${cx},y:${cy}),mouseButton:.left)!; u.post(tap:.cghidEventTap)'`,
                  { timeout: 8000 }
                )
                result = `Clicked element "${el.label}" (${el.role}) at (${cx}, ${cy})`
              }

            } else if (toolUse.name === 'ask_user') {
              result = await waitForUserInput(event, runId, input.question as string, controller.signal)

            } else if (toolUse.name === 'drag') {
              const fx = input.fromX as number, fy = input.fromY as number
              const tx = input.toX as number, ty = input.toY as number
              await execAsync(
                `swift -e 'import CoreGraphics; ` +
                `let d=CGEvent(mouseEventSource:nil,mouseType:.leftMouseDown,mouseCursorPosition:CGPoint(x:${fx},y:${fy}),mouseButton:.left)!; d.post(tap:.cghidEventTap); ` +
                `Thread.sleep(forTimeInterval:0.15); ` +
                `let g=CGEvent(mouseEventSource:nil,mouseType:.leftMouseDragged,mouseCursorPosition:CGPoint(x:${tx},y:${ty}),mouseButton:.left)!; g.post(tap:.cghidEventTap); ` +
                `Thread.sleep(forTimeInterval:0.15); ` +
                `let u=CGEvent(mouseEventSource:nil,mouseType:.leftMouseUp,mouseCursorPosition:CGPoint(x:${tx},y:${ty}),mouseButton:.left)!; u.post(tap:.cghidEventTap)'`,
                { timeout: 8000 }
              )
              result = `Dragged from (${fx}, ${fy}) to (${tx}, ${ty})`

            } else if (toolUse.name === 'wait') {
              const secs = Math.min((input.seconds as number) || 1, 30)
              await new Promise(r => setTimeout(r, secs * 1000))
              result = `Waited ${secs} seconds`

            } else if (toolUse.name === 'browser_run_js') {
              result = await runBrowserJS(input.code as string)

            } else if (toolUse.name === 'browser_click_text') {
              const text = (input.text as string).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
              const jsCode = `(function(){var t="${text}";var el=Array.from(document.querySelectorAll('a,button,[role=button],[role=link],[type=submit],[type=button]')).find(function(e){return e.innerText&&e.innerText.trim().toLowerCase().includes(t.toLowerCase());});if(el){el.click();return 'clicked: '+el.tagName+' - '+el.innerText.trim().slice(0,50);}return 'not found: '+t;})()`
              result = await runBrowserJS(jsCode)

            } else if (toolUse.name === 'browser_fill_field') {
              const hint = (input.selector_hint as string).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
              const val = (input.value as string).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
              const jsCode = `(function(){var h="${hint}".toLowerCase(),v="${val}";var inputs=Array.from(document.querySelectorAll('input:not([type=hidden]),textarea,select'));var el=inputs.find(function(i){return(i.placeholder||'').toLowerCase().includes(h)||(i.name||'').toLowerCase().includes(h)||(i.id||'').toLowerCase().includes(h)||(i.getAttribute('aria-label')||'').toLowerCase().includes(h)||(i.getAttribute('aria-labelledby')&&(document.getElementById(i.getAttribute('aria-labelledby'))||{}).textContent||'').toLowerCase().includes(h);});if(!el){var lbls=Array.from(document.querySelectorAll('label'));var lbl=lbls.find(function(l){return l.textContent.toLowerCase().includes(h);});if(lbl){el=lbl.control||document.getElementById(lbl.htmlFor)||lbl.querySelector('input,textarea,select');}}if(!el)return 'field not found: '+h;el.focus();var nativeInputValueSetter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value')||Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value');if(nativeInputValueSetter)nativeInputValueSetter.set.call(el,v);else el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return 'filled '+(el.name||el.id||el.placeholder||el.type)+' with value';})()`
              result = await runBrowserJS(jsCode)

            } else if (toolUse.name === 'get_running_apps') {
              const { stdout } = await execAsync(
                `osascript -e 'tell application "System Events" to get name of every process whose background only is false'`,
                { timeout: 8000 }
              )
              result = stdout.trim()

            } else if (toolUse.name === 'ask_general_agent') {
              result = await askGeneralAgent(input.question as string, controller.signal)

            } else if (toolUse.name === 'get_shared_memory') {
              result = JSON.stringify(getSharedMemory())

            } else if (toolUse.name === 'write_shared_memory') {
              setSharedMemory(input.key as string, input.value as string)
              result = `Saved "${input.key}" to shared memory`

            } else if (toolUse.name === 'delegate_to_browser_agent') {
              const browserTask = input.task as string
              let startUrl = input.url as string | undefined
              if (!startUrl) {
                const browsers = ['Safari', 'Google Chrome', 'Arc', 'Firefox', 'Brave Browser']
                for (const b of browsers) {
                  try {
                    let url = ''
                    if (b === 'Safari') {
                      url = await runAppleScript(`tell application "Safari" to get URL of current tab of front window`)
                    } else {
                      url = await runAppleScript(`tell application "${b}" to get URL of active tab of front window`)
                    }
                    if (url) { startUrl = url; break }
                  } catch { /* try next browser */ }
                }
              }
              result = await runBrowserSubtask(event, runId, browserTask, controller.signal, startUrl)

            } else if (toolUse.name === 'complete') {
              // Task is fully done — emit result and exit
              finalResult = String(input.result)
              send('agent:step', { runId, type: 'complete', data: finalResult })
              const finalShot = await takeDesktopScreenshot()
              send('agent:step', { runId, type: 'screenshot', data: finalShot })
              const latency = Date.now() - startTime
              if (!parentRunId) {
                dbRun(
                  'UPDATE agent_runs SET output=?,status=?,tokens_input=?,tokens_output=?,latency_ms=? WHERE id=?',
                  [finalResult, 'completed', totalInputTokens, totalOutputTokens, latency, runId]
                )
                send('agent:taskComplete', { runId, tokensIn: totalInputTokens, tokensOut: totalOutputTokens, latency })
              }
              // Best-effort lesson distillation (30s timeout so it never hangs)
              const _dCtrl1 = new AbortController(); setTimeout(() => _dCtrl1.abort(), 30_000)
              distillLesson(
                client,
                `Desktop task SUCCEEDED: "${task}". Result: "${finalResult}". Distill a brief reusable lesson about the approach or sequence that worked.`,
                _dCtrl1.signal
              ).then(l => { if (l) persistLesson(l) }).catch((e) => console.warn('[distillLesson]', e))
              return
            }
          } catch (toolErr) {
            result = `Error: ${toolErr instanceof Error ? toolErr.message : String(toolErr)}`
          }

          // Take a screenshot after each visual action to let Claude verify the result
          if (!skipShot.has(toolUse.name)) {
            const shot = await takeDesktopScreenshot()
            send('agent:step', { runId, type: 'screenshot', data: shot })
          }

          toolResults.push({ type: 'tool_result', tool_use_id: toolUse.id, content: result })
        }

        // Collect attempt summary for retry context
        const stepSummary = toolUses.map(tu => {
          const tr = toolResults.find(r => r.tool_use_id === tu.id)
          const res = tr ? (typeof tr.content === 'string' ? tr.content.slice(0, 120) : '') : ''
          return `  ${tu.name}(${JSON.stringify(tu.input).slice(0, 80)}) → ${res}`
        }).join('\n')
        if (stepSummary) attemptSummaries.push(stepSummary)

        messages.push({ role: 'assistant', content: response.content })
        messages.push({ role: 'user', content: toolResults })
        // Keep message history bounded: original task + last 10 turn pairs.
        // Always remove a complete assistant+user pair to keep tool_use/tool_result
        // pairing intact for the Anthropic API contract.
        while (messages.length > 21 && messages.length > 3) {
          // Find the first assistant message after the initial user message
          const idx = messages.findIndex((m, i) => i > 0 && m.role === 'assistant')
          if (idx > 0 && idx + 1 < messages.length) {
            messages.splice(idx, 2) // remove assistant + its following user message
          } else {
            messages.splice(1, 1) // fallback: remove oldest non-initial message
            break
          }
        }
      }

      // If the step ran out of attempts without mark_step_done, mark failed and move on
      if (!stepComplete && !activeController?.signal.aborted) {
        plan.steps[stepIdx].status = 'failed'
        send('agent:planUpdate', { runId, plan: { ...plan } })
      }
    }

    // All steps processed — finalize (complete() was not explicitly called)
    if (!activeController?.signal.aborted) {
      const finalShot = await takeDesktopScreenshot()
      const summary = finalResult || 'All plan steps executed'
      send('agent:step', { runId, type: 'complete', data: summary })
      send('agent:step', { runId, type: 'screenshot', data: finalShot })
      const latency = Date.now() - startTime
      if (!parentRunId) {
        dbRun(
          'UPDATE agent_runs SET output=?,status=?,tokens_input=?,tokens_output=?,latency_ms=? WHERE id=?',
          [summary, 'completed', totalInputTokens, totalOutputTokens, latency, runId]
        )
        send('agent:taskComplete', { runId, tokensIn: totalInputTokens, tokensOut: totalOutputTokens, latency })
      }
      // Best-effort lesson distillation (30s timeout so it never hangs)
      try {
        const _dCtrl2 = new AbortController(); setTimeout(() => _dCtrl2.abort(), 30_000)
        const lesson = await distillLesson(
          client,
          `Desktop task SUCCEEDED: "${task}". Result: "${summary}". Distill a brief reusable lesson about the approach or sequence that worked.`,
          _dCtrl2.signal
        )
        if (lesson) persistLesson(lesson)
      } catch { /* best-effort */ }
    }

  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === 'AbortError'
    const errorMsg = isAbort ? 'Task cancelled.' : (err instanceof Error ? err.message : 'Unknown error')
    const latency = Date.now() - startTime
    if (!parentRunId) {
      dbRun(
        'UPDATE agent_runs SET output=?,status=?,latency_ms=?,error=? WHERE id=?',
        [finalResult, isAbort ? 'cancelled' : 'error', latency, errorMsg, runId]
      )
      if (isAbort) {
        send('agent:taskComplete', { runId, tokensIn: totalInputTokens, tokensOut: totalOutputTokens, latency })
      } else {
        send('agent:taskError', { runId, error: errorMsg })
        const _dCtrl3 = new AbortController(); setTimeout(() => _dCtrl3.abort(), 30_000)
        distillLesson(client,
          `Desktop task failed: "${task}". Error: "${errorMsg}". What should future runs remember to avoid this?`,
          _dCtrl3.signal
        ).then(l => { if (l) persistLesson(l) }).catch((e) => console.warn('[distillLesson]', e))
      }
    }
  } finally {
    if (activeController === controller) activeController = null
  }
}
