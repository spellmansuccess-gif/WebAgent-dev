import * as playwright from 'playwright'
import Anthropic from '@anthropic-ai/sdk'
import * as child_process from 'child_process'
import { buildSystemPrompt } from './webagent-system-prompt'
import * as util from 'util'
import * as os from 'os'
import * as fs from 'fs'
import * as path from 'path'
import { randomUUID, createHash } from 'crypto'
import { IpcMainInvokeEvent, ipcMain } from 'electron'
import { dbRun, dbAll } from './database.service'
import { getSettings, saveSettings } from './settings.service'
import { learnFromBrowserRun } from './workflow-learning.service'
import { detectEditorType, getEditorContent, setEditorContent, typeIntoEditor } from './editor.service'
import { performLogin } from './loginHandler'
import { launchChromeWithCDP, connectCDP, createCDPHealthMonitor } from './cdpConnectionManager'
import { findCDPEndpoint } from './cdpConnectionManager'
import { getAgentSettings } from './agentSettings'
import { isStrictAuthUrl, waitForAuthCompletion } from './twoFAWaiter'
import { performGoogleAuth } from './googleAuthHandler'

const execAsync$1 = util.promisify(child_process.exec)

// ── Model pricing (USD per 1M tokens) ─────────────────────────────────────

const MODEL_PRICING: Record<string, { input: number; output: number; cacheWrite: number; cacheRead: number }> = {
  'claude-sonnet-4-6':          { input: 3.00,  output: 15.00, cacheWrite: 3.75, cacheRead: 0.30 },
  'claude-sonnet-4-6-20250514': { input: 3.00,  output: 15.00, cacheWrite: 3.75, cacheRead: 0.30 },
  'claude-haiku-4-5-20251001':  { input: 0.80,  output:  4.00, cacheWrite: 1.00, cacheRead: 0.08 },
  'claude-sonnet-4-5':          { input: 3.00,  output: 15.00, cacheWrite: 3.75, cacheRead: 0.30 },
  'claude-opus-4-5':            { input: 15.00, output: 75.00, cacheWrite: 18.75, cacheRead: 1.50 },
}

function calcCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cacheWriteTokens = 0,
  cacheReadTokens = 0
): number {
  const p = MODEL_PRICING[model] ?? MODEL_PRICING['claude-sonnet-4-6']
  return (
    inputTokens       * p.input      / 1_000_000 +
    outputTokens      * p.output     / 1_000_000 +
    cacheWriteTokens  * p.cacheWrite / 1_000_000 +
    cacheReadTokens   * p.cacheRead  / 1_000_000
  )
}

// ── Types ──────────────────────────────────────────────────────────────────

export interface PlanStep {
  index: number
  description: string
  doneCriteria: string
  status: 'pending' | 'active' | 'done' | 'failed'
}

export interface AgentPlan {
  totalSteps: number
  currentStepIndex: number
  steps: PlanStep[]
}

interface TaskMemory {
  targetUrl: string
  currentUrl: string
  loginState: 'unknown' | 'logged_in' | 'logged_out'
  captchaDetected: boolean
  lastStablePageDescription: string
  filledFields: Record<string, string>
  clickedElements: string[]
  notes: string[]
}

interface FrameInfo {
  /** Zero-based position in page.frames() (0 = main frame) */
  index: number
  /** Value of the iframe's name attribute, or empty string */
  name: string
  /** iframe src URL as reported by Playwright, or empty string */
  src: string
  /** True when the frame shares the same origin as the top page */
  sameOrigin: boolean
  /** True when contentDocument is accessible (same-origin and not sandboxed) */
  accessible: boolean
  /** Rendered width in CSS pixels, or 0 if not determinable */
  width: number
  /** Rendered height in CSS pixels, or 0 if not determinable */
  height: number
}

// ── State ──────────────────────────────────────────────────────────────────

let _view: Electron.BrowserView | null = null
let activeController$1: AbortController | null = null
let activeBrowser: playwright.Browser | null = null
let activeContext: playwright.BrowserContext | null = null
const resumeResolvers = new Map<string, () => void>()
const pausedRuns = new Set<string>()
let activeRunId: string | null = null
let pendingUserMessages: string[] = []
let activeBreakpoints: Set<number> = new Set()
let isCDPMode = false

// ── Browser view stubs (Playwright takes over the real window) ────────────

export function initBrowserView(v: Electron.WebContentsView): void {
  _view = v as unknown as Electron.BrowserView
}

export function setBrowserBounds(_b: Electron.Rectangle): void {}

export function showBrowser(): void {}

export function hideBrowser(): void {
  _view?.setVisible(false)
  _view?.webContents.loadURL('about:blank')
}

export function browserNavigate(_url: string): void {}

export function browserGoBack(): void {}

export function browserGoForward(): void {}

// ── Task control ──────────────────────────────────────────────────────────

export function setBrowserBreakpoints(breakpoints: number[]): void {
  activeBreakpoints = new Set(breakpoints)
}

export function cancelBrowserTask(): void {
  activeController$1?.abort()
  activeController$1 = null
  if (!isCDPMode) {
    activeContext?.close().catch(() => {})
    activeBrowser?.close().catch(() => {})
  }
  activeContext = null
  activeBrowser = null
  isCDPMode = false
  resumeResolvers.forEach((resolve) => resolve())
  resumeResolvers.clear()
  pausedRuns.clear()
  activeRunId = null
  pendingUserMessages = []
  activeBreakpoints = new Set()
}

export function pauseBrowserTask(): void {
  if (activeRunId) pausedRuns.add(activeRunId)
}

export function sendUserMessage(msg: string): void {
  pendingUserMessages.push(msg.trim())
}

export function resumeBrowserTask(): void {
  if (!activeRunId) return
  const runId = activeRunId
  pausedRuns.delete(runId)
  resumeResolvers.get(runId)?.()
  resumeResolvers.delete(runId)
}

// ── Utilities ─────────────────────────────────────────────────────────────

async function waitForPageLoad(page: playwright.Page, includeNetworkIdle = true): Promise<void> {
  await page.waitForLoadState('domcontentloaded', { timeout: 1000 }).catch(() => {})
  if (includeNetworkIdle) {
    // Race networkidle against a DOM-readiness check — whichever fires first wins.
    // Reduces worst-case wait from 2500ms → 1200ms on SPAs and fast pages.
    await Promise.race([
      page.waitForLoadState('networkidle', { timeout: 1200 }).catch(() => {}),
      page.waitForFunction(
        () => document.readyState === 'complete' && (document.body?.children?.length ?? 0) > 1,
        { timeout: 1200 }
      ).catch(() => {})
    ])
  }
}

/**
 * Validates and repairs a message array before sending to the Anthropic API.
 * Enforces two invariants:
 *   1. Alternating roles: user → assistant → user → assistant → ...
 *   2. Every tool_use block in an assistant message must have a matching
 *      tool_result in the immediately following user message.
 *
 * If violations are found, the offending messages are removed or patched
 * in-place so the API call succeeds. This is the last line of defense.
 */
function sanitizeMessages(msgs: Anthropic.MessageParam[]): void {
  // Pass 1: ensure every assistant message with tool_use has a following
  // user message containing the matching tool_results
  for (let i = 0; i < msgs.length; i++) {
    const msg = msgs[i]
    if (msg.role !== 'assistant' || !Array.isArray(msg.content)) continue

    const toolUseIds = (msg.content as any[])
      .filter((b: any) => b.type === 'tool_use')
      .map((b: any) => b.id as string)
    if (toolUseIds.length === 0) continue

    const next = msgs[i + 1]
    if (!next || next.role !== 'user') {
      msgs.splice(i, 1)
      i--
      continue
    }

    const resultIds = new Set<string>()
    if (Array.isArray(next.content)) {
      for (const block of next.content as any[]) {
        if (block.type === 'tool_result') resultIds.add(block.tool_use_id)
      }
    }

    const missing = toolUseIds.filter(id => !resultIds.has(id))
    if (missing.length > 0) {
      const patches = missing.map(id => ({
        type: 'tool_result' as const,
        tool_use_id: id,
        content: 'Tool execution skipped',
        is_error: true,
      }))
      if (Array.isArray(next.content)) {
        ;(next.content as any[]).unshift(...patches)
      } else {
        next.content = [
          ...patches,
          { type: 'text', text: typeof next.content === 'string' ? next.content : '' },
        ] as any
      }
    }
  }

  // Pass 2: merge consecutive same-role messages (especially consecutive users)
  for (let i = 1; i < msgs.length; i++) {
    if (msgs[i].role === msgs[i - 1].role && msgs[i].role === 'user') {
      // Merge into the earlier message
      const prev = msgs[i - 1]
      const curr = msgs[i]
      const prevContent = typeof prev.content === 'string'
        ? [{ type: 'text' as const, text: prev.content }]
        : (prev.content as any[])
      const currContent = typeof curr.content === 'string'
        ? [{ type: 'text' as const, text: curr.content }]
        : (curr.content as any[])
      prev.content = [...prevContent, ...currContent] as any
      msgs.splice(i, 1)
      i--
    }
  }

  // Pass 3: first message must be role=user
  if (msgs.length > 0 && msgs[0].role !== 'user') {
    msgs.unshift({ role: 'user', content: '(system initialization)' })
  }
}

function summarizeAndPrune(msgs: Anthropic.MessageParam[]): void {
  for (let i = 1; i < msgs.length - 1; i++) {
    const curr = msgs[i]
    const next = msgs[i + 1]
    const nextIsToolResults =
      next.role === 'user' &&
      Array.isArray(next.content) &&
      next.content.length > 0 &&
      (next.content[0] as any)?.type === 'tool_result'
    if (curr.role === 'assistant' && nextIsToolResults) {
      // Extract tool names from the assistant message without an API call
      const toolNames = Array.isArray(curr.content)
        ? (curr.content as any[])
            .filter((b: any) => b.type === 'tool_use')
            .map((b: any) => b.name as string)
            .join(', ')
        : ''
      // Extract a brief excerpt from the first tool result
      const firstResult = (next.content as any[])[0]
      const resultText =
        typeof firstResult?.content === 'string'
          ? firstResult.content.slice(0, 120)
          : ''
      const summary = toolNames
        ? `${toolNames}${resultText ? ': ' + resultText : ''}`
        : 'action completed'
      msgs.splice(i, 2, {
        role: 'user',
        content: `[Prior turn]: ${summary}`
      })
      i-- // adjust index after splice so the next iteration checks the right element
    }
  }
  // Fallback: if nothing was compressible but still over limit, drop the oldest
  // turn pair (assistant + user tool_result) to keep tool_use/tool_result pairing intact.
  // If index 1 is an assistant message, remove it AND the following user message together.
  // If index 1 is a user message, it's safe to remove just that one.
  if (msgs.length > 2) {
    if (msgs[1]?.role === 'assistant' && msgs.length > 3) {
      msgs.splice(1, 2)
    } else {
      msgs.splice(1, 1)
    }
  }
}

async function takeScreenshot(page: playwright.Page): Promise<string> {
  try {
    const viewport = page.viewportSize()
    const buf = await page.screenshot({
      type: 'jpeg',
      quality: 50,
      ...(viewport ? { clip: { x: 0, y: 0, width: viewport.width, height: viewport.height } } : {}),
      timeout: 5000
    })
    return buf.toString('base64')
  } catch (err) {
    console.warn('[takeScreenshot] failed:', err)
    return ''
  }
}

/**
 * Scans all frames on the page and returns structured metadata for each.
 * Index 0 is always the main frame. Cross-origin frames are reported with
 * accessible=false. Never throws.
 */
async function getFrames(page: playwright.Page): Promise<FrameInfo[]> {
  const frames = page.frames()
  const results: FrameInfo[] = []

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]
    let name = ''
    let src = ''
    let sameOrigin = false
    let accessible = false
    let width = 0
    let height = 0

    try {
      name = frame.name() ?? ''
      src = frame.url() ?? ''

      const pageOrigin = new URL(page.url()).origin
      const frameOrigin = src ? new URL(src).origin : pageOrigin
      sameOrigin = pageOrigin === frameOrigin

      const dims = await frame.evaluate(() => {
        const el = window.frameElement as HTMLIFrameElement | null
        return { accessible: true, width: el?.offsetWidth ?? 0, height: el?.offsetHeight ?? 0 }
      }).catch(() => ({ accessible: false, width: 0, height: 0 }))

      accessible = dims.accessible
      width = dims.width
      height = dims.height
    } catch (err) {
      console.warn('[iframe] getFrames: error inspecting frame', i,
        err instanceof Error ? err.message : String(err))
    }

    results.push({ index: i, name, src, sameOrigin, accessible, width, height })
  }

  return results
}

/**
 * Returns the Playwright Frame matching the given name, src substring, or CSS selector.
 * Falls back to mainFrame() if no match is found. Never throws.
 *
 * @param frameSelector - iframe name attribute, src URL substring, or CSS selector
 *
 * @example
 * const frame = await getFrameContext(page, 'payment-iframe')
 * await frame.fill('[name="card-number"]', '4111111111111111')
 */
async function getFrameContext(
  page: playwright.Page,
  frameSelector: string
): Promise<playwright.Frame> {
  try {
    const byName = page.frames().find((f) => f.name() === frameSelector)
    if (byName) return byName

    const bySrc = page.frames().find((f) => f.url().includes(frameSelector))
    if (bySrc) return bySrc

    const handle = await page.locator(frameSelector).elementHandle({ timeout: 2000 }).catch(() => null)
    if (handle) {
      const contentFrame = await handle.contentFrame().catch(() => null)
      if (contentFrame) return contentFrame
    }
  } catch (err) {
    console.warn('[iframe] getFrameContext: error resolving selector', frameSelector,
      err instanceof Error ? err.message : String(err))
  }

  console.warn('[iframe] getFrameContext: no frame matched selector', frameSelector, '— using mainFrame')
  return page.mainFrame()
}

/**
 * Extracts full page text including accessible same-origin iframes.
 * Cross-origin or sandboxed iframes produce a metadata placeholder instead of throwing.
 * Result is always truncated to 12000 characters. Never throws.
 *
 * @example
 * const content = await extractFullPageContent(page)
 * result = content
 */
async function extractFullPageContent(page: playwright.Page): Promise<string> {
  let text = ''

  try {
    text = await page.evaluate(() => (document.body as HTMLElement).innerText ?? '').catch(() => '')
  } catch {
    text = ''
  }

  for (const frame of page.frames().slice(1)) {
    const frameSrc = frame.url() ?? ''
    const frameName = frame.name() ?? ''
    const label = frameName ? `name="${frameName}"` : frameSrc ? `src="${frameSrc}"` : 'unnamed'

    try {
      const frameText = await frame.evaluate(() => (document.body as HTMLElement)?.innerText ?? '')
      if (frameText && frameText.trim().length > 0) {
        text += `\n\n[iframe ${label}]\n${frameText}`
      }
    } catch (err) {
      console.warn('[iframe] extractFullPageContent: cannot access frame', label, '—',
        err instanceof Error ? err.message : String(err))
      text += `\n\n[cross-origin iframe: ${label}, inaccessible]`
    }
  }

  return text.slice(0, 12000)
}

/**
 * Waits for a specific iframe to finish loading (domcontentloaded).
 * Returns the Frame on success, or null if the frame is not found or times out.
 * Never throws.
 *
 * @param frameSelector - iframe name or CSS selector
 * @param timeout - max wait in milliseconds (default 5000)
 *
 * @example
 * const frame = await waitForFrameLoad(page, '#checkout-frame', 8000)
 * if (frame) await frame.fill('[name="email"]', 'user@example.com')
 */
async function waitForFrameLoad(
  page: playwright.Page,
  frameSelector: string,
  timeout = 5000
): Promise<playwright.Frame | null> {
  try {
    const frame = await getFrameContext(page, frameSelector)

    if (frame === page.mainFrame() && frameSelector !== '') {
      console.warn('[iframe] waitForFrameLoad: frame not found for selector', frameSelector, 'on', page.url())
      return null
    }

    await frame.waitForLoadState('domcontentloaded', { timeout })
    return frame
  } catch (err) {
    console.warn('[iframe] waitForFrameLoad: timeout or error for selector', frameSelector,
      'on', page.url(), err instanceof Error ? err.message : String(err))
    return null
  }
}

function persistLesson(lesson: string, platform?: string): void {
  const entry = platform ? `[${platform}] ${lesson}` : lesson
  const existing = getSettings().learnedLessons ?? []
  const deduped = Array.from(new Set([...existing, entry])).slice(-20)
  saveSettings({ learnedLessons: deduped })
}

function filterLessons(lessons: string[], hostname: string): string[] {
  return lessons
    .filter((l) => {
      const m = l.match(/^\[([^\]]+)\]/)
      if (!m) return true
      return hostname.includes(m[1]) || m[1].includes(hostname)
    })
    .map((l) => l.replace(/^\[[^\]]+\]\s*/, ''))
}

function persistLessonDB(
  agentId: string,
  lesson: string,
  hostname: string,
  trigger: 'success' | 'failure' | 'slow' | 'step_fail'
): void {
  const existing = dbAll(
    'SELECT id FROM agent_lessons WHERE agent_id=? AND hostname=? AND lesson=?',
    [agentId, hostname, lesson]
  )
  if (existing.length > 0) return
  dbRun(
    'INSERT INTO agent_lessons (id,agent_id,hostname,lesson,trigger,created_at) VALUES (?,?,?,?,?,?)',
    [randomUUID(), agentId, hostname, lesson, trigger, new Date().toISOString()]
  )
}

function getLessonsDB(agentId: string, hostname: string): string[] {
  const rows = dbAll(
    `SELECT lesson FROM agent_lessons
     WHERE agent_id=? AND (hostname=? OR hostname='')
     ORDER BY created_at DESC LIMIT 30`,
    [agentId, hostname]
  ) as { lesson: string }[]
  return rows.map((r) => r.lesson)
}

function getRelevantLessons(agentId: string, hostname: string, query: string, limit = 5): string[] {
  const all = getLessonsDB(agentId, hostname)
  if (all.length === 0) return []
  const queryWords = new Set(query.toLowerCase().split(/\W+/).filter((w) => w.length > 3))
  const scored = all.map((lesson) => {
    const lessonWords = lesson.toLowerCase().split(/\W+/).filter((w) => w.length > 3)
    const score = lessonWords.reduce((s, w) => s + (queryWords.has(w) ? 1 : 0), 0)
    return { lesson, score }
  })
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.lesson)
}

async function distillLesson(
  client: Anthropic,
  context: string,
  signal: AbortSignal
): Promise<string | null> {
  try {
    const response = await client.messages.create(
      {
        model: 'claude-sonnet-4-6',
        max_tokens: 200,
        system:
          'You extract a single, actionable, reusable lesson from a browser automation task outcome. The lesson must be specific enough to change future agent behaviour on this site or task type. Include: what worked or failed, which tool or selector to use (or avoid), and any site-specific quirk. Output only the lesson as 1–3 plain sentences. No preamble, no lists.',
        messages: [{ role: 'user', content: context }]
      },
      { signal }
    )
    const text = (response.content.find((b) => b.type === 'text') as any)?.text?.trim()
    return text && text.length > 10 ? text : null
  } catch {
    return null
  }
}

// ── Plan generation ───────────────────────────────────────────────────────

async function generatePlan(
  client: Anthropic,
  task: string,
  screenshot: string,
  signal: AbortSignal,
  lastContext: { task: string; url: string; summary: string } | null,
  historyContext: string | null,
  lessonsContext: string | null
): Promise<AgentPlan> {
  try {
    const taskText = lastContext
      ? `Prior context — last task: "${lastContext.task}"\nEnded at: ${lastContext.url}\nOutcome: ${lastContext.summary}\n\nIf the current task is a continuation of or related to the above, include a first step to navigate to ${lastContext.url} to resume from where you left off.\n\nCurrent task: ${task}`
      : `Task: ${task}`
    const historyLine = historyContext
      ? `\n\nPast runs on this site:\n${historyContext}\n\nAvoid steps that previously failed. Replicate patterns that succeeded.`
      : ''
    const lessonsLine = lessonsContext
      ? `\n\nLessons learned from past runs:\n${lessonsContext}\n\nAvoid approaches that previously failed. Incorporate these lessons into your plan.`
      : ''
    const response = await client.messages.create(
      {
        model: 'claude-sonnet-4-6',
        max_tokens: 1024,
        system: `You are a web automation planner. Given a task description and initial browser screenshot,\noutput a JSON execution plan with 3–15 clear, sequential steps (use more steps for complex multi-page tasks). Each step must have:\n- description: what action to perform (concise, imperative)\n- doneCriteria: one concrete observable signal that proves this step is complete (what you will SEE)\nFor tasks spanning multiple pages or requiring data collection across several URLs, break each page visit into its own step.\nReturn ONLY valid JSON. No markdown, no explanation. Schema: {"steps":[{"description":"...","doneCriteria":"..."}]}`,
        messages: [
          {
            role: 'user',
            content: [
              ...(screenshot
                ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: screenshot } }]
                : []),
              { type: 'text' as const, text: `${taskText}${historyLine}${lessonsLine}\n\nGenerate execution plan as JSON.` }
            ]
          }
        ]
      },
      { signal }
    )
    const text = (response.content.find((b) => b.type === 'text') as any)?.text ?? '{}'
    const match = text.match(/\{[\s\S]*\}/)
    const parsed = match ? JSON.parse(match[0]) : { steps: [] }
    const rawSteps: { description: string; doneCriteria: string }[] = parsed.steps ?? []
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
  } catch {
    return {
      totalSteps: 1,
      currentStepIndex: 0,
      steps: [{ index: 1, description: task, doneCriteria: 'Task completed', status: 'active' }]
    }
  }
}

// ── Computer Use API (optional mode) ──────────────────────────────────────

const CUA_TOOL: Anthropic.Tool = {
  name: 'computer',
  description: 'Use a mouse and keyboard to interact with a computer, and view the results of your actions. Before calling this tool for the first time on a page, always call it with action: screenshot to see the current state.',
  input_schema: {
    type: 'object' as const,
    properties: {
      action: {
        type: 'string',
        enum: ['screenshot', 'left_click', 'right_click', 'middle_click', 'double_click', 'type', 'key', 'mouse_move', 'scroll', 'left_click_drag']
      },
      coordinate: { type: 'array', items: { type: 'number' }, description: '[x, y] pixel coordinates' },
      text: { type: 'string', description: 'Text to type or key to press' },
      direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
      amount: { type: 'number', description: 'Scroll amount in pixels' }
    },
    required: ['action']
  }
}

async function runComputerUseStep(
  client: Anthropic,
  page: playwright.Page,
  task: string,
  signal: AbortSignal,
  send: (channel: string, data: any) => void,
  runId: string
): Promise<{ result: string; inputTokens: number; outputTokens: number; cacheWrite: number; cacheRead: number; cost: number }> {
  const viewport = page.viewportSize() ?? { width: 1280, height: 800 }
  const messages: Anthropic.MessageParam[] = []
  let result = ''
  let inputTokens = 0
  let outputTokens = 0
  let cacheWrite = 0
  let cacheRead = 0
  let cost = 0
  const MAX_CUA_TURNS = 30

  for (let turn = 0; turn < MAX_CUA_TURNS; turn++) {
    if (signal.aborted) break

    const shot = await takeScreenshot(page)
    if (turn === 0) {
      messages.push({
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg' as const, data: shot } },
          { type: 'text', text: `Task: ${task}\nScreen dimensions: ${viewport.width}x${viewport.height}\nUse the computer tool to complete this task. Start by taking a screenshot to see the current state.` }
        ] as Anthropic.MessageParam['content']
      })
    }

    const systemCached = [
      { type: 'text' as const, text: `You are a computer use agent. Control the browser to complete the task. The screen is ${viewport.width}x${viewport.height} pixels. When done, respond with plain text summary of what you accomplished.`, cache_control: { type: 'ephemeral' as const } }
    ]

    sanitizeMessages(messages)

    const stream = client.messages.stream(
      {
        model: 'claude-sonnet-4-6',
        max_tokens: 4096,
        system: systemCached as Anthropic.TextBlockParam[],
        tools: [CUA_TOOL],
        messages
      },
      { signal }
    )

    stream.on('text', (text: string) => {
      send('agent:step', { runId, type: 'thinking_delta', data: text })
    })

    const response = await stream.finalMessage()
    const usage = response.usage
    const cw = (usage as any)?.cache_creation_input_tokens ?? 0
    const cr = (usage as any)?.cache_read_input_tokens ?? 0
    inputTokens  += usage?.input_tokens ?? 0
    outputTokens += usage?.output_tokens ?? 0
    cacheWrite   += cw
    cacheRead    += cr
    cost         += calcCost('claude-sonnet-4-6', response.usage.input_tokens, response.usage.output_tokens, cw, cr)

    messages.push({ role: 'assistant', content: response.content })

    // Use stop_details (SDK v0.82+) for structured stop reason
    const cuaStopDetails = (response as any).stop_details
    if (response.stop_reason === 'end_turn' || cuaStopDetails?.type === 'end_turn') {
      const textBlock = response.content.find((b) => b.type === 'text') as any
      result = textBlock?.text ?? 'Task completed via computer use'
      break
    }

    const toolUses = response.content.filter((b) => b.type === 'tool_use') as Anthropic.ToolUseBlock[]
    if (toolUses.length === 0) break

    const toolResults: any[] = []
    for (const toolUse of toolUses) {
      const input = toolUse.input as any
      let toolResult: any = ''

      if (input.action === 'screenshot') {
        const s = await takeScreenshot(page)
        toolResult = [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: s } }]
      } else if (input.action === 'left_click' && input.coordinate) {
        await page.mouse.click(input.coordinate[0], input.coordinate[1])
        await waitForPageLoad(page)
        const s = await takeScreenshot(page)
        send('agent:step', { runId, type: 'screenshot', data: s })
        toolResult = 'Clicked'
      } else if (input.action === 'double_click' && input.coordinate) {
        await page.mouse.dblclick(input.coordinate[0], input.coordinate[1])
        await waitForPageLoad(page)
        toolResult = 'Double-clicked'
      } else if (input.action === 'right_click' && input.coordinate) {
        await page.mouse.click(input.coordinate[0], input.coordinate[1], { button: 'right' })
        toolResult = 'Right-clicked'
      } else if (input.action === 'middle_click' && input.coordinate) {
        await page.mouse.click(input.coordinate[0], input.coordinate[1], { button: 'middle' })
        toolResult = 'Middle-clicked'
      } else if (input.action === 'mouse_move' && input.coordinate) {
        await page.mouse.move(input.coordinate[0], input.coordinate[1])
        toolResult = 'Moved mouse'
      } else if (input.action === 'type' && input.text) {
        await page.keyboard.type(input.text)
        toolResult = `Typed: ${input.text}`
      } else if (input.action === 'key' && input.text) {
        await page.keyboard.press(input.text)
        await waitForPageLoad(page)
        toolResult = `Pressed: ${input.text}`
      } else if (input.action === 'scroll' && input.coordinate) {
        const delta = (input.direction === 'down' ? 1 : -1) * (input.amount ?? 400)
        await page.mouse.wheel(0, delta)
        toolResult = 'Scrolled'
      } else if (input.action === 'left_click_drag' && input.coordinate) {
        const [x, y] = input.coordinate
        await page.mouse.down()
        await page.mouse.move(x, y)
        await page.mouse.up()
        toolResult = 'Dragged'
      } else {
        toolResult = `Unknown action: ${input.action}`
      }

      toolResults.push({ type: 'tool_result', tool_use_id: toolUse.id, content: toolResult })
    }
    messages.push({ role: 'user', content: toolResults })
  }

  return { result, inputTokens, outputTokens, cacheWrite, cacheRead, cost }
}

/**
 * Stable portion of the step system prompt — identical across all retry
 * attempts for a given step, so it qualifies for Anthropic prompt-cache hits.
 * Computed once per step before the attempt loop.
 */
function buildStepStaticSystem(
  base: string,
  platformHint: string,
  filteredLessons: string[],
  codeLanguage?: string
): string {
  const platformSection = platformHint ? `\n\nPlatform guidance: ${platformHint}` : ''
  const lessonsSection =
    filteredLessons && filteredLessons.length > 0
      ? `\n\nLessons from previous runs:\n${filteredLessons.map((l, i) => `${i + 1}. ${l}`).join('\n')}`
      : ''
  const codeErrorSection =
    codeLanguage && CODE_ERROR_HINTS[codeLanguage]
      ? `\n\n## Language-Specific Error Guidance (${codeLanguage.toUpperCase()})\n${CODE_ERROR_HINTS[codeLanguage]}`
      : ''
  return `${base}${platformSection}${codeErrorSection}${lessonsSection}`
}

/**
 * Dynamic portion of the step system prompt — changes on every attempt because
 * it embeds the current step index, attempt number, completed steps, and live
 * memory. NOT cached so Claude always sees the current state.
 */
function buildStepDynamicSystem(
  plan: AgentPlan,
  stepIdx: number,
  memory: TaskMemory,
  attempt: number
): string {
  const step = plan.steps[stepIdx]
  const doneSteps = plan.steps
    .filter((s) => s.status === 'done')
    .map((s) => `  ✓ ${s.description}`)
    .join('\n')
  const memLines = [
    memory.targetUrl ? `Target URL: ${memory.targetUrl}` : '',
    memory.currentUrl && memory.currentUrl !== memory.targetUrl ? `Current URL: ${memory.currentUrl}` : '',
    memory.loginState !== 'unknown' ? `Login: ${memory.loginState}` : '',
    Object.keys(memory.filledFields).length ? `Filled: ${JSON.stringify(memory.filledFields)}` : '',
    memory.notes.length ? `Notes: ${memory.notes.slice(-5).join(' | ')}` : ''
  ]
    .filter(Boolean)
    .join('\n  ')
  return `

=== EXECUTE STEP ${step.index} of ${plan.totalSteps}${attempt > 0 ? ` — attempt ${attempt + 1}` : ''} ===
Action   : ${step.description}
Done when: ${step.doneCriteria}
${doneSteps ? `\nCompleted so far:\n${doneSteps}\n` : ''}
=== MEMORY ===
  ${memLines || '(empty)'}

FOLLOW THESE STEPS IN ORDER:
1. Check the current browser screenshot
2. If a cookie banner or popup is visible, call handle_popup first
3. Perform the action described above (prefer click_element / fill_field over coordinates)
4. Verify the result in the next screenshot
5. When "${step.doneCriteria}" is confirmed visible, call mark_step_done
6. Do NOT call complete() yet — only after ALL ${plan.totalSteps} steps are done
- If you see ANY human verification prompt — CAPTCHA, "make sure it's you", "verify it's you", "confirm your identity", "not a robot", 2FA/MFA code entry, SMS/email/phone verification, security challenge, or any page requiring human action — call request_human_verification with a clear description of what the user needs to do. The agent will wait automatically for the page to redirect after verification completes.`
}

// ── Popup dismissal ───────────────────────────────────────────────────────

async function dismissPopup(page: playwright.Page): Promise<string> {
  const selectors = [
    '[aria-label*="Close" i]',
    '[aria-label*="Dismiss" i]',
    'button:has-text("Accept all")',
    'button:has-text("Accept All")',
    'button:has-text("Accept cookies")',
    'button:has-text("Accept")',
    'button:has-text("Reject all")',
    'button:has-text("Reject")',
    'button:has-text("Decline")',
    'button:has-text("Close")',
    'button:has-text("Dismiss")',
    'button:has-text("No thanks")',
    'button:has-text("Not now")',
    '[class*="cookie"] button',
    '[id*="cookie"] button',
    '[class*="consent"] button',
    '[class*="banner"] button',
    '[class*="modal"] [class*="close" i]'
  ]
  const check = async (sel: string) => {
    const el = page.locator(sel).first()
    if (await el.isVisible({ timeout: 400 })) return { el, sel }
    return null
  }
  const results = await Promise.allSettled(selectors.map(check))
  const match = results.find((r) => r.status === 'fulfilled' && r.value)
  if (match?.status === 'fulfilled' && match.value) {
    try {
      await match.value.el.click()
      return `Dismissed: ${match.value.sel}`
    } catch {}
  }
  return 'No popup found'
}

// ── CDP / browser launch ──────────────────────────────────────────────────

let _healthMonitorHandle: NodeJS.Timeout | null = null

// Set to true when launchBrowser() successfully connected to Chrome via CDP,
// false when it had to fall back to bundled Chromium.
let cdpFallbackOccurred = false

async function launchBrowser(
  type: 'chromium' | 'chrome' | 'firefox' | 'chrome-cdp'
): Promise<playwright.Browser> {
  cdpFallbackOccurred = false
  const stealthArgs = [
    '--window-size=1280,800',
    '--disable-blink-features=AutomationControlled',
    '--no-first-run',
    '--no-default-browser-check'
  ]
  if (type === 'chrome-cdp') {
    const { cdpPort, cdpRetryAttempts, cdpHealthIntervalMs } = getAgentSettings()
    const profileDir = path.join(os.homedir(), '.webagent-chrome-profile')

    // Check if Chrome is already running with a CDP endpoint; if not, launch it
    const existing = await findCDPEndpoint(cdpPort)
    if (!existing) {
      await launchChromeWithCDP(profileDir, cdpPort)
    }

    let browser: playwright.Browser
    try {
      browser = await connectCDP(cdpPort, cdpRetryAttempts)
    } catch (err) {
      console.warn('[browser] CDP connect failed — falling back to Chromium:', err)
      isCDPMode = false
      cdpFallbackOccurred = true
      return playwright.chromium.launch({
        headless: false,
        args: ['--window-size=1280,800', '--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'],
        ignoreDefaultArgs: ['--enable-automation']
      })
    }

    if (_healthMonitorHandle) clearInterval(_healthMonitorHandle)
    _healthMonitorHandle = createCDPHealthMonitor(cdpPort, cdpHealthIntervalMs, () => {
      console.warn('[browser] CDP health check failed — browser may have been closed')
    })

    isCDPMode = true
    return browser
  }
  if (type === 'chrome') {
    return playwright.chromium.launch({
      channel: 'chrome',
      headless: false,
      args: stealthArgs,
      ignoreDefaultArgs: ['--enable-automation']
    })
  }
  if (type === 'firefox') {
    return playwright.firefox.launch({ headless: false, args: ['--width=1280', '--height=800'] })
  }
  return playwright.chromium.launch({
    headless: false,
    args: stealthArgs,
    ignoreDefaultArgs: ['--enable-automation']
  })
}

// ── Task summary & recovery ───────────────────────────────────────────────

async function generateTaskSummary(
  client: Anthropic,
  task: string,
  plan: AgentPlan,
  finalResult: string,
  signal: AbortSignal
): Promise<string> {
  try {
    const stepSummary = plan.steps
      .map((s) => `[${s.status.toUpperCase()}] ${s.description}`)
      .join('\n')
    const response = await client.messages.create(
      {
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 200,
        system:
          'Summarize a web automation task outcome in 2-3 concise sentences. State what was accomplished or what failed. Be specific.',
        messages: [
          {
            role: 'user',
            content: `Task: ${task}\n\nSteps:\n${stepSummary}\n\nAgent result: ${finalResult || 'No explicit result'}\n\nWrite a 2-3 sentence outcome summary.`
          }
        ]
      },
      { signal }
    )
    return (
      (response.content.find((b) => b.type === 'text') as any)?.text ?? (finalResult || 'Task completed.')
    )
  } catch {
    return finalResult || 'Task completed.'
  }
}

// Auth URL detection is handled by isStrictAuthUrl from twoFAWaiter.ts

async function recoverFailedStep(
  client: Anthropic,
  page: playwright.Page,
  task: string,
  failedStep: PlanStep,
  remainingSteps: PlanStep[],
  signal: AbortSignal
): Promise<{ action: 'retry' | 'replan'; instruction?: string; steps?: { description: string; doneCriteria: string }[] }> {
  try {
    const currentUrl = page.url()
    const onAuthPage = isStrictAuthUrl(currentUrl)

    // If we're inside an OAuth/login flow, never suggest navigating away —
    // that would destroy the session token. Force a retry that waits for the
    // human verification to complete instead.
    if (onAuthPage) {
      return {
        action: 'retry',
        instruction: `Still on authentication page (${currentUrl}). Do NOT navigate away. Call request_human_verification — the agent will wait automatically for the sign-in or 2FA step to complete and the page to redirect.`
      }
    }

    const screenshot = await takeScreenshot(page)
    const response = await client.messages.create(
      {
        model: 'claude-sonnet-4-6',
        max_tokens: 1024,
        system:
          'You are a web automation recovery expert. A step failed. Analyze the page and decide how to recover. Respond with ONLY valid JSON — no markdown, no explanation.\n\nCRITICAL: If the current URL is an authentication, OAuth, or 2FA page, NEVER suggest navigating away from it. The session will be destroyed. Instead, retry with request_human_verification.',
        messages: [
          {
            role: 'user',
            content: [
              ...(screenshot
                ? [{ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: screenshot } }]
                : []),
              {
                type: 'text' as const,
                text: `Task: ${task}\nCurrent URL: ${currentUrl}\nFailed step: "${failedStep.description}"\nDone criteria: "${failedStep.doneCriteria}"\nRemaining: ${remainingSteps.map((s) => s.description).join(', ') || 'none'}\n\nChoose A or B:\nA) Retry differently: {"action":"retry","instruction":"revised single action to try"}\nB) Replan remaining: {"action":"replan","steps":[{"description":"...","doneCriteria":"..."}]}\n\nJSON only:`
              }
            ]
          }
        ]
      },
      { signal }
    )
    const text = (response.content.find((b) => b.type === 'text') as any)?.text ?? '{}'
    const match = text.match(/\{[\s\S]*\}/)
    if (match) return JSON.parse(match[0])
    return { action: 'retry', instruction: 'Try an alternative approach to complete this step' }
  } catch {
    return { action: 'retry', instruction: 'Try an alternative approach to complete this step' }
  }
}

// ── Locator helpers ───────────────────────────────────────────────────────

function resolveLocator(
  page: playwright.Page,
  input: Record<string, any>
): playwright.Locator | null {
  if (input.testid) return page.getByTestId(String(input.testid))
  if (input.label) return page.getByLabel(String(input.label), { exact: false })
  if (input.placeholder) return page.getByPlaceholder(String(input.placeholder), { exact: false })
  if (input.role && input.name) return page.getByRole(input.role, { name: String(input.name) })
  if (input.role) return page.getByRole(input.role)
  if (input.text) return page.getByText(String(input.text), { exact: false })
  return null
}

function resolveLocatorInFrame(
  frame: playwright.Frame,
  input: Record<string, any>
): playwright.Locator | null {
  if (input.testid) return frame.getByTestId(String(input.testid))
  if (input.label) return frame.getByLabel(String(input.label), { exact: false })
  if (input.placeholder) return frame.getByPlaceholder(String(input.placeholder), { exact: false })
  if (input.role && input.name) return frame.getByRole(input.role, { name: String(input.name) })
  if (input.role) return frame.getByRole(input.role)
  if (input.text) return frame.getByText(String(input.text), { exact: false })
  return null
}

// ── Platform hints ────────────────────────────────────────────────────────

const PLATFORM_HINTS: Record<string, string> = {
  'gmail.com': `Gmail navigation and email tasks:
- To open Gmail: navigate to https://mail.google.com
- To compose: click the "Compose" button (pencil/pen icon, top-left area)
- To fill recipient: click the "To" field and type the email address, then press Tab
- To fill subject: click the Subject field and type
- To fill body: click the message body area and type
- To send: click the "Send" button (bottom of compose window)
- To search emails: use the search bar at the top
- To open an email: click on the email row in the inbox list
- To reply: open the email, then click "Reply" button
- To forward: open the email, then click "Forward" (may be under ⋮ menu)
- To delete: open email or select it, then click trash icon or press #
- To archive: click the archive (box with down arrow) icon
- Labels appear in the left sidebar — click to filter by label
- If login is needed, use get_saved_credentials with domain "gmail.com"
- Use browser_run_js as escape hatch for complex DOM interactions within Gmail`.trim(),

  'mail.google.com': `Gmail navigation and email tasks:
- To compose: click the "Compose" button (pencil/pen icon, top-left area)
- To fill recipient: click the "To" field and type the email address, then press Tab
- To fill subject: click the Subject field and type
- To fill body: click the message body area and type
- To send: click the "Send" button (bottom of compose window)
- To search emails: use the search bar at the top
- To open an email: click on the email row in the inbox list
- To reply: open the email, then click "Reply" button
- To forward: open the email, then click "Forward" (may be under ⋮ menu)
- To delete: open email or select it, then click trash icon or press #
- To archive: click the archive icon
- Use browser_run_js as escape hatch for complex DOM interactions within Gmail`.trim(),

  'outlook.com': `Outlook / Outlook.com email tasks:
- To compose a new email: click "New mail" or "+ New message" button
- To fill recipient: click the "To" field and type the address
- To fill subject: click the Subject field and type
- To fill body: click in the message body and type
- To send: click the "Send" button
- To search: use the search bar at the top
- To open an email: click on it in the email list
- To reply: open the email, click "Reply"
- To forward: open the email, click "Forward"
- To delete: select email and click Delete or press Delete key
- If login needed, use get_saved_credentials with domain "outlook.com"`.trim(),

  'live.com': `Outlook / Live.com email tasks:
- To compose: click "New mail" button
- To fill recipient: type in the "To" field
- To send: click the "Send" button
- If login needed, use get_saved_credentials with domain "live.com"`.trim(),

  'codefinity.com': `Three exercise types exist on Codefinity — detect from screenshot before acting:

CODE TASK (a dark code editor is visible with full code, no ___ blanks):
1. code_editor_get_language → code_editor_read → write solution → run_code → capture_test_output
2. Run button is labelled "Check" — run_code clicks it automatically
3. After clicking Check, WAIT — output takes 3–4 seconds to appear below the editor
4. Call capture_test_output to read the output panel below the editor
5. Fix errors using code_editor_replace_lines (surgical fixes only)
6. MULTI-EDITOR WARNING: the page may show an example editor on the left and the exercise editor on the right. Always use file_index: 1 for the exercise editor. Use list_interactive_elements to confirm which editor index is active before writing.

FILL-IN-THE-BLANK TASK (code editor visible but contains ___ placeholder blanks):
1. Call code_editor_read first — if the result contains ___ placeholders, this is a fill-in-the-blank task
2. DO NOT use code_editor_write or type_into_editor — these target the wrong DOM layer
3. Click directly on each ___ blank in the editor to focus it, then type the value using the keyboard type tool
4. Use list_interactive_elements with filter "inputs" to find the blank input fields if click-by-coordinate fails
5. After filling all blanks, click "Check" using click_element or run_code

MCQ / THEORY TASK (radio buttons or option cards visible, no code editor):
1. Use extract_content to read the question and all options
2. Use click_element to select the correct answer radio button or option card
3. Click the "Check" or "Submit answer" button with click_element
4. Read the feedback with capture_test_output or extract_content

SUCCESS DETECTION: task is complete when you see a green checkmark, "Correct!", "Well done!", or the progress bar advances — check the screenshot after running.

NAVIGATION: after success, look for a "Next" button or right-arrow to advance to the next exercise.

Always use capture_test_output (NOT capture_console) to read check results.`.trim(),

  'codecademy.com':
    'Output appears in the terminal pane at the bottom of the screen. Click "Run" to execute. Compiler errors show the line number and error message in the terminal. Use capture_test_output after running; fall back to capture_console for JS runtime errors.',

  'hackerrank.com':
    'Use "Run Code" for testing, not "Submit". Results appear in the right panel below the editor. Compilation errors show line:column format in the result panel. Use capture_test_output to read the right panel; use capture_console if runtime errors are missing.',

  'codewars.com':
    'Click "Test" first to see test failures; only click "Attempt" when all tests pass. Test output appears in the bottom panel with PASS/FAIL per case. Errors include the line number from the stack trace. Use capture_test_output to read results.',

  'leetcode.com':
    'After clicking "Run Code", wait 3–5s for async results to load. Test output appears in the bottom drawer panel. Compile errors show the line number inline. Use capture_test_output to read results from the bottom drawer; do NOT use capture_console for compile errors.',

  'replit.com':
    'Click the Run button at the top of the page. Console output appears in the bottom pane to the right. Runtime errors from Node/Python print to the console pane. Use capture_console to read runtime output; use capture_test_output if a test framework output panel is visible.'
}

const CODE_ERROR_HINTS: Record<string, string> = {
  cpp: `g++ error format: "file.cpp:LINE:COL: error: MESSAGE". Read first error first — later errors are often cascades. Common patterns: "undefined reference" → missing definition; "segmentation fault" → out-of-bounds or null dereference; "off-by-one" → loop condition. Fix: identify exact line number, call code_editor_replace_lines for ONLY that range. Do NOT rewrite the whole file.`,
  python: `Read the LAST line of the Traceback first. Common: IndentationError, NameError, TypeError. Fix only the offending lines.`,
  java: `"FILE.java:LINE: error:" format. NullPointerException → check the stack trace line. Fix only broken lines, preserve class structure.`,
  javascript: `Runtime only — use capture_console. SyntaxError shows line ref. TypeError → null/undefined. Fix only those lines.`,
  typescript: `"TS#### error" with line:col. Do not bypass with "as any". Fix flagged lines only.`
}

function getPlatformHint(url: string): string {
  if (!url) return ''
  try {
    const host = new URL(url.startsWith('http') ? url : `https://${url}`).hostname
    const entry = Object.entries(PLATFORM_HINTS).find(([k]) => host.includes(k))
    return entry ? entry[1] : ''
  } catch {
    return ''
  }
}

function getHostname(url: string): string {
  if (!url) return ''
  try {
    return new URL(url.startsWith('http') ? url : `https://${url}`).hostname
  } catch {
    return ''
  }
}

// ── Main task runner ──────────────────────────────────────────────────────

const STEALTH_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export async function runBrowserTask(
  event: IpcMainInvokeEvent,
  agentId: string,
  _agentName: string,
  systemPrompt: string,
  task: string,
  runId: string,
  browserType: 'chromium' | 'chrome' | 'firefox' | 'chrome-cdp' | null,
  timeoutMinutes: number | null,
  parentRunId?: string,
  parentSignal?: AbortSignal
): Promise<void> {
  const { anthropicApiKey, lastTaskContext, learnedLessons = [] } = getSettings()
  if (!anthropicApiKey) {
    event.sender.send('agent:taskError', {
      runId,
      error: 'API key not set. Click "API Key" to configure.'
    })
    return
  }
  pendingUserMessages = []
  isCDPMode = false
  activeRunId = runId

  // If a previous run left the controller in an aborted state, reset it
  if (activeController$1?.signal.aborted) {
    activeController$1 = null
  }
  // Clean up stale browser state from a previous crashed run
  if (activeBrowser || activeContext) {
    if (!isCDPMode) {
      activeContext?.close().catch(() => {})
      activeBrowser?.close().catch(() => {})
    }
    activeContext = null
    activeBrowser = null
  }

  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 90000 })
  const controller = new AbortController()
  activeController$1 = controller

  // Propagate parent abort signal to this controller (for subtask delegation)
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort()
    } else {
      parentSignal.addEventListener('abort', () => controller.abort(), { once: true })
    }
  }

  const send = (channel: string, data: any) => {
    if (!event.sender.isDestroyed()) {
      try { event.sender.send(channel, data) } catch { /* window destroyed between check and send */ }
    }
  }

  let remainingMs = (timeoutMinutes ?? 0) * 60 * 1000
  let _pauseStartMs = 0
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null

  function armTimeout() {
    if (remainingMs > 0) {
      timeoutHandle = setTimeout(() => controller.abort(), remainingMs)
    }
  }
  function pauseTimeout() {
    if (timeoutHandle) { clearTimeout(timeoutHandle); timeoutHandle = null }
    _pauseStartMs = Date.now()
  }
  function resumeTimeout() {
    remainingMs -= (Date.now() - _pauseStartMs)
    if (remainingMs > 0) armTimeout(); else controller.abort()
  }

  if (timeoutMinutes && timeoutMinutes > 0) armTimeout()

  const effectiveBrowserType =
    (browserType ?? getSettings().browserType ?? 'chromium') as 'chromium' | 'chrome' | 'firefox' | 'chrome-cdp'
  let browser: playwright.Browser
  let context: playwright.BrowserContext
  let page: playwright.Page
  try {
    browser = await launchBrowser(effectiveBrowserType)
    activeBrowser = browser
    // Notify renderer if Chrome CDP was requested but fell back to Chromium
    if (cdpFallbackOccurred) {
      send('agent:step', {
        runId,
        type: 'thinking',
        data: '⚠️ Could not connect to Chrome via CDP after 20 s — running in isolated Chromium instead. To use Chrome CDP, make sure Google Chrome is installed at /Applications/Google Chrome.app.'
      })
    }
    if (isCDPMode) {
      const contexts = browser.contexts()
      context = contexts.length > 0 ? contexts[0] : await browser.newContext()
    } else {
      const isRealChrome = effectiveBrowserType === 'chrome'
      context = await browser.newContext({
        userAgent: isRealChrome ? undefined : STEALTH_UA,
        viewport: { width: 1280, height: 800 },
        locale: 'en-US',
        timezoneId: 'America/New_York'
      })
    }
    activeContext = context
    const existingPages = isCDPMode ? context.pages() : []
    page = existingPages.length > 0 ? existingPages[existingPages.length - 1] : await context.newPage()
  } catch (launchErr) {
    const msg = (launchErr as any)?.message ?? String(launchErr)
    send('agent:taskError', { runId, error: 'Failed to launch browser: ' + msg })
    if (timeoutHandle) clearTimeout(timeoutHandle)
    if (activeController$1 === controller) activeController$1 = null
    if (activeRunId === runId) activeRunId = null
    return
  }

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined, configurable: true })
    if (!(window as any).chrome) {
      ;(window as any).chrome = {
        runtime: {
          onConnect: { addListener: () => {} },
          onMessage: { addListener: () => {} }
        }
      }
    }
    const pluginData = [
      { name: 'Chrome PDF Plugin', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
      { name: 'Chrome PDF Viewer', filename: 'mhjfbmdgcfjbbpaeojofohoefgiehjai', description: '' },
      { name: 'Native Client', filename: 'internal-nacl-plugin', description: '' }
    ]
    const fakePlugins = Object.create(PluginArray.prototype)
    pluginData.forEach((p, i) => {
      const plugin = Object.create(Plugin.prototype)
      Object.defineProperty(plugin, 'name', { get: () => p.name })
      Object.defineProperty(plugin, 'filename', { get: () => p.filename })
      Object.defineProperty(plugin, 'description', { get: () => p.description })
      ;(fakePlugins as any)[i] = plugin
    })
    Object.defineProperty(fakePlugins, 'length', { get: () => pluginData.length })
    Object.defineProperty(navigator, 'plugins', { get: () => fakePlugins, configurable: true })
    Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'], configurable: true })
    ;(window as any).__consoleLogs = []
    for (const level of ['log', 'error', 'warn'] as const) {
      const orig = (console[level] as Function).bind(console)
      ;(console as any)[level] = (...args: any[]) => {
        ;(window as any).__consoleLogs.push({ level, msg: args.map(String).join(' ') })
        orig(...args)
      }
    }
    window.addEventListener('unhandledrejection', (e) => {
      ;(window as any).__consoleLogs.push({ level: 'error', msg: String(e.reason) })
    })
  })

  page.on('dialog', async (dialog) => {
    await dialog.accept().catch(() => {})
  })

  const onNavigate = () => send('browser:urlChange', { url: page.url() })
  page.on('load', onNavigate)
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) onNavigate()
  })

  // Track new tabs/windows opened by clicked links (target="_blank", window.open, etc.)
  let pendingNewPage: playwright.Page | null = null
  context.on('page', (newPage) => { pendingNewPage = newPage })

  const priorSessionLine = lastTaskContext
    ? `\n\nPrior session context: The last completed task was "${lastTaskContext.task}", ending at ${lastTaskContext.url}. Use this if the current task is related.`
    : ''

  const savedCreds = (dbAll('SELECT site_name, site_url FROM site_credentials ORDER BY site_name') as { site_name: string; site_url: string }[])
  const credHint = savedCreds.length > 0
    ? `\n\nSaved credentials available (use get_saved_credentials to retrieve them):\n` +
      savedCreds.map(c => {
        let domain = c.site_url
        try { domain = new URL(c.site_url).hostname } catch { /* use raw value */ }
        return `- ${c.site_name}: call get_saved_credentials("${domain}")`
      }).join('\n')
    : ''

  const baseSystem =
    (systemPrompt ||
      buildSystemPrompt(`You are WebAgent's Browser Agent controlling a real browser window visible on the user's screen. You have a structured plan and memory — use them. Be methodical and verify each step is complete before moving on.

Login guidance: CRITICAL RULE — whenever you see a login form, email/password fields, or any authentication page, you MUST call get_saved_credentials first with the site's domain before typing anything. Do this even if you are already on the login form and did not need to click select_login. Never type credentials without calling get_saved_credentials first. If credentials are returned, use fill_field to enter the username and password. If no credentials are found, stop and inform the user. To navigate to a login page from a home page, use select_login first.

Clicking buttons & interactive elements — PREFER JAVASCRIPT:
When click_element fails or produces no response, use run_js to click via JavaScript:
  run_js with code: document.querySelector('button[data-testid="submit"]').click()
  or: document.querySelector('[aria-label="Run"]').click()
  or: [...document.querySelectorAll('button')].find(b => b.textContent.includes('Submit'))?.click()
JavaScript clicks bypass overlay issues, invisible-element guards, and intercepted event handlers that cause Playwright clicks to fail silently. Use querySelector with aria-label, data-testid, or textContent matching. Always try click_element first, but switch to run_js immediately on the first failure — do not retry click_element more than once on the same target.

Code editor guidance — STRICT PROTOCOL:
1. Call code_editor_get_language FIRST to detect the language.
2. Call code_editor_read SECOND — never write code without reading existing content first.
3. For targeted fixes: use code_editor_replace_lines — it uses the editor's JavaScript API (monaco.executeEdits / cm.dispatch) which is far more reliable than typing. Specify the exact start_line and end_line to replace.
4. For full rewrites (last resort only): use code_editor_write — it calls the editor's setValue() API directly. NEVER use fill_field or type to write code into an editor — these get intercepted by the editor's key handler and produce garbled output.
5. After writing/replacing: call run_code, then capture_test_output to read the full output panel.
6. On errors: read the line numbers from the compiler/interpreter output, then call code_editor_replace_lines for ONLY the broken lines. Do NOT touch passing lines.
7. Repeat run → read → fix cycle until all tests pass.
8. If errors are not visible in the UI output panel, call capture_console to check browser console runtime errors.
9. SURGICAL FIXES ONLY (code_editor_replace_lines). Full file rewrite (code_editor_write) is an absolute last resort and requires exhausting all targeted fixes first.
10. If the editor is inside an iframe, the code_editor tools automatically search frames — you do NOT need to switch frames manually.`)) +
    `\n\nReasoning discipline: Before every action, state in one sentence what you observe and what you expect the action to accomplish. If an action fails, you MUST change your approach — never repeat an identical action without modifying the selector, strategy, or tool. When multiple elements could match, use list_interactive_elements to enumerate them before choosing. Prefer semantic selectors (label, role, testid) over pixel coordinates. If you have attempted the same action 2+ times without progress, stop and call list_interactive_elements or extract_content to re-read the page state before trying again.` +
    `\n\nMulti-page task guidance: For tasks that span multiple pages or require gathering data from several sources:\n1. Complete each page's actions fully before navigating away.\n2. Use append_memory after each page to record key data (URLs found, values extracted, form state).\n3. If a step requires information collected in a prior step, read it from memory notes before acting.\n4. When a page requires waiting for dynamic content to load, call wait_for with the expected element before interacting.\n5. If you realize mid-task that more steps are needed than planned, use the recovery mechanism — call complete with a brief summary of remaining work only after ALL steps are truly done.` +
    `\n\nExercise type detection: If the current page shows radio buttons, checkboxes, or selectable option cards instead of a code editor, it is a theory/MCQ task — use extract_content to read the question and options, click_element to select the correct answer, then click the submit/check button.` +
    `\n\nHuman verification & 2FA workflow:\n1. Call request_human_verification the moment you see ANY verification prompt — CAPTCHA, "make sure it's you", "verify it's you", 2FA/MFA code entry, SMS/email/phone challenge, security check, or any page requiring human action.\n2. Provide a clear reason describing exactly what the user must do (e.g. "Please tap Yes on your iPhone to approve the Google sign-in prompt").\n3. Wait — do NOT navigate, click, or take any action while the task is paused.\n4. After the user acts and clicks Resume, the system automatically waits for the full OAuth/auth redirect chain to complete before returning control to you. You will receive a result containing the URL you have landed on.\n5. Read that URL. If it is the authenticated destination (e.g. coursera.org dashboard), continue the original task from that page. Do NOT call request_human_verification again.\n6. If the result URL is still on an auth domain, take a screenshot to assess the state before deciding next action.` +
    credHint +
    priorSessionLine

  const startTime = Date.now()
  dbRun(
    'INSERT INTO agent_runs (id,agent_id,input,output,status,tokens_input,tokens_output,latency_ms,error,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    [runId, agentId, task, '', 'running', 0, 0, 0, '', new Date().toISOString()]
  )

  const tools: Anthropic.Tool[] = [
    {
      name: 'navigate',
      description: 'Navigate to a URL',
      input_schema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] }
    },
    {
      name: 'click',
      description: 'Click at pixel coordinates (fallback when semantic targeting fails)',
      input_schema: {
        type: 'object',
        properties: { x: { type: 'number' }, y: { type: 'number' } },
        required: ['x', 'y']
      }
    },
    {
      name: 'type',
      description: 'Type text into the currently focused element',
      input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }
    },
    {
      name: 'key',
      description: 'Press a keyboard key (e.g. "Return", "Tab", "Escape", "Control+a")',
      input_schema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] }
    },
    {
      name: 'scroll',
      description: 'Scroll the page up or down. Use amount 400 for small scrolls, 800 for a full screen, 1500+ for long pages. Call multiple times if content is not yet visible.',
      input_schema: {
        type: 'object',
        properties: {
          direction: { type: 'string', enum: ['up', 'down'] },
          amount: { type: 'number', description: 'Pixels to scroll (default 400). Use 800 for a full viewport height.' }
        },
        required: ['direction']
      }
    },
    {
      name: 'extract_content',
      description: 'Extract visible text content from the current page (max 12000 chars)',
      input_schema: { type: 'object', properties: {} }
    },
    {
      name: 'click_element',
      description:
        'Click an element by accessible label, role, placeholder, or data-testid. Preferred over coordinate click.',
      input_schema: {
        type: 'object',
        properties: {
          label: { type: 'string', description: 'Visible text label or aria-label' },
          role: { type: 'string', description: 'ARIA role e.g. button, link, textbox, checkbox' },
          name: { type: 'string', description: 'Accessible name when combined with role' },
          placeholder: { type: 'string', description: 'Placeholder attribute value' },
          testid: { type: 'string', description: 'data-testid attribute value' },
          text: { type: 'string', description: 'Visible text content of the element' },
          nth: { type: 'number', description: 'Zero-based index if multiple match (default 0)' }
        }
      }
    },
    {
      name: 'fill_field',
      description:
        'Clear and fill a form field by label, placeholder, or data-testid. Better than clicking+typing.',
      input_schema: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          placeholder: { type: 'string' },
          testid: { type: 'string' },
          text: { type: 'string', description: 'Visible label text near the field' },
          value: { type: 'string', description: 'Text to fill in' }
        },
        required: ['value']
      }
    },
    {
      name: 'wait_for',
      description: 'Wait until a specific element is visible on the page before continuing.',
      input_schema: {
        type: 'object',
        properties: {
          selector: { type: 'string', description: 'CSS selector' },
          label: { type: 'string', description: 'Accessible label' },
          role: { type: 'string', description: 'ARIA role' },
          text: { type: 'string', description: 'Visible text to wait for' },
          timeout_ms: { type: 'number', description: 'Max wait in milliseconds (default 5000)' }
        }
      }
    },
    {
      name: 'handle_popup',
      description: 'Auto-detect and dismiss cookie banners, consent dialogs, and newsletter modals.',
      input_schema: { type: 'object', properties: {} }
    },
    {
      name: 'mark_step_done',
      description: 'Mark the current plan step as fully completed and advance to the next step. Only call this when the step\'s done criteria are FULLY met — not as a progress checkpoint. The verified_by field must describe the observable outcome that proves completion (e.g. "green checkmark appeared", "page navigated to dashboard", "test output shows 3/3 passed").',
      input_schema: {
        type: 'object',
        properties: {
          verified_by: {
            type: 'string',
            description: 'The observable evidence that proves this step is fully complete (must be specific and task-relevant, not a description of UI state)'
          },
          step_number: {
            type: 'number',
            description: 'The 1-based step number you are completing (must match the current step shown in browser state context)'
          }
        },
        required: ['verified_by']
      }
    },
    {
      name: 'append_memory',
      description: 'Save an important observation to task memory for use in future iterations.',
      input_schema: {
        type: 'object',
        properties: { note: { type: 'string' } },
        required: ['note']
      }
    },
    {
      name: 'complete',
      description:
        'Signal task completion with a summary. Also use with result="__CAPTCHA_DETECTED__" if a CAPTCHA appears.',
      input_schema: {
        type: 'object',
        properties: { result: { type: 'string' } },
        required: ['result']
      }
    },
    {
      name: 'request_human_verification',
      description:
        'Signal that a human verification step is required in the browser window. Call this whenever you see: CAPTCHA, "make sure it\'s you", "verify it\'s you", "confirm your identity", "not a robot", 2FA/MFA code prompts, SMS/email/phone verification, security challenges, or any page that requires the human to take action before you can continue. The agent will wait automatically for the verification to complete and the page to redirect — do NOT navigate away.',
      input_schema: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            description: 'Describe what the user needs to do, e.g. "Please solve the CAPTCHA in the browser window" or "Please enter the 2FA code sent to your phone"'
          }
        },
        required: ['reason']
      }
    },
    {
      name: 'select_login',
      description:
        'Finds and clicks the Login or Sign-in link/button on the current page. Use this when you need to navigate to a login form.',
      input_schema: { type: 'object', properties: {} }
    },
    {
      name: 'get_saved_credentials',
      description:
        'Retrieves saved login credentials for a website. Call this before filling login forms.',
      input_schema: {
        type: 'object',
        properties: {
          domain: { type: 'string', description: 'Website domain, e.g. "github.com"' }
        },
        required: ['domain']
      }
    },
    {
      name: 'perform_login',
      description:
        'PREFERRED login tool. Performs a complete, bulletproof login flow: detects single-step vs multi-step forms, fills username, verifies password entry (retries up to 3×), finds and clicks the submit/Next button with state verification, and falls back to Enter if needed. Use this instead of manually calling fill_field + click_element for login forms. Requires credentials from get_saved_credentials first.',
      input_schema: {
        type: 'object',
        properties: {
          username: { type: 'string', description: 'Login username or email address' },
          password: { type: 'string', description: 'Login password' },
          hostname: { type: 'string', description: 'Site hostname for lesson tracking, e.g. "github.com"' }
        },
        required: ['username', 'password']
      }
    },
    {
      name: 'code_editor_read',
      description:
        'Read the current code from a Monaco or CodeMirror editor on the page. Returns all editor instances when multiple files are present. Use this before making changes.',
      input_schema: {
        type: 'object',
        properties: {
          file_index: {
            type: 'number',
            description:
              'Zero-based index of the editor instance to read (default 0). Use when multiple editors are present.'
          }
        }
      }
    },
    {
      name: 'code_editor_write',
      description:
        'Replace ALL code in a Monaco or CodeMirror editor. Always call code_editor_read first. For single-line or targeted fixes prefer code_editor_replace_lines.',
      input_schema: {
        type: 'object',
        properties: {
          code: {
            type: 'string',
            description:
              'The complete code to place in the editor, including any required boilerplate'
          },
          file_index: { type: 'number', description: 'Zero-based index of the editor to write (default 0).' }
        },
        required: ['code']
      }
    },
    {
      name: 'code_editor_replace_lines',
      description:
        'Replace a specific range of lines in the editor by line number. Use for targeted bug fixes without rewriting the entire file.',
      input_schema: {
        type: 'object',
        properties: {
          start_line: { type: 'number', description: '1-based start line number (inclusive)' },
          end_line: { type: 'number', description: '1-based end line number (inclusive)' },
          new_code: { type: 'string', description: 'Replacement text for those lines' },
          file_index: { type: 'number', description: 'Zero-based editor index (default 0)' }
        },
        required: ['start_line', 'end_line', 'new_code']
      }
    },
    {
      name: 'code_editor_get_language',
      description:
        'Detect the programming language set in the current code editor (e.g. "python", "javascript", "java"). Call this before writing code to ensure correct syntax.',
      input_schema: { type: 'object', properties: {} }
    },
    {
      name: 'type_into_editor',
      description:
        'Type code into the editor character-by-character, triggering autocomplete and lint on each keystroke. Use this instead of code_editor_write when the platform requires live keystroke events (e.g. Codefinity). Slower but more reliable for syntax-sensitive editors. WARNING: on pages with multiple editors (e.g. an example panel on the left and an exercise editor on the right), this tool targets editor index 0 by default — which may be the read-only example/preview panel. If typing appears in the wrong editor, use file_index: 1 (or higher) to target the correct exercise editor.',
      input_schema: {
        type: 'object',
        properties: {
          code: { type: 'string', description: 'The code to type into the editor' },
          delay: { type: 'number', description: 'Milliseconds between keystrokes (default 15)' },
          clear_first: {
            type: 'boolean',
            description: 'Select-all and delete before typing (default true)'
          }
        },
        required: ['code']
      }
    },
    {
      name: 'run_js',
      description:
        'Execute arbitrary JavaScript on the page via page.evaluate(). Use this to click buttons that Playwright cannot reach, read DOM state, or interact with page APIs directly. Returns the stringified result.',
      input_schema: {
        type: 'object',
        properties: {
          code: {
            type: 'string',
            description: 'JavaScript code to execute in the page context. Use document.querySelector() to find elements. Return a value to get it back as the result.'
          }
        },
        required: ['code']
      }
    },
    {
      name: 'run_code',
      description:
        'Click the Run, Execute, Check, or Submit button to execute the code in the editor. Returns the actual test output text from the results panel.',
      input_schema: {
        type: 'object',
        properties: {
          selector: {
            type: 'string',
            description:
              'Optional CSS selector for a specific run button if the default detection fails'
          }
        }
      }
    },
    {
      name: 'capture_test_output',
      description:
        'Read the current content of the test results or code output panel without clicking Run again. Use after run_code to re-read output, or when results load asynchronously.',
      input_schema: {
        type: 'object',
        properties: {
          selector: {
            type: 'string',
            description: 'Optional CSS selector for the output container'
          }
        }
      }
    },
    {
      name: 'capture_console',
      description:
        'Return all console.log, console.error, and unhandled promise rejection messages captured since the page loaded or since last call. Useful for seeing runtime errors not shown in the UI.',
      input_schema: { type: 'object', properties: {} }
    },
    {
      name: 'browser_run_js',
      description:
        'Execute JavaScript in the current browser page and return the result (string). Use as an escape hatch when standard tools fail — e.g. read iframe text, query elements by custom logic, or interact with complex dynamic UIs like Gmail. Code runs inside an IIFE.',
      input_schema: {
        type: 'object',
        properties: {
          code: {
            type: 'string',
            description:
              'JavaScript to execute. Use return to return a value. Example: return document.title'
          }
        },
        required: ['code']
      }
    },
    {
      name: 'list_frames',
      description:
        'List all iframes present on the current page. Returns index, name, src URL, whether the frame is same-origin (content accessible) or cross-origin (content inaccessible), and its pixel dimensions. Use this when you cannot find expected content with other tools — the page may contain iframes.',
      input_schema: { type: 'object', properties: {} }
    },
    {
      name: 'list_interactive_elements',
      description:
        'Enumerate all interactive elements currently visible on the page (buttons, links, inputs, selects, checkboxes). Returns a numbered list with each element\'s tag, role, visible text, aria-label, placeholder, testid, and id. Use this BEFORE click_element or fill_field when you are unsure which element to target, when a click failed, or when the page has many similar-looking controls.',
      input_schema: {
        type: 'object',
        properties: {
          filter: {
            type: 'string',
            description: 'Which elements to include: "buttons", "links", "inputs", or "all" (default "all")'
          }
        }
      }
    }
  ]

  const contextPrefix = lastTaskContext
    ? `[Prior session: "${lastTaskContext.task}" — ended at ${lastTaskContext.url}. Outcome: ${lastTaskContext.summary}]\n\n`
    : ''
  // Task context is folded into the first currentMessages user block (with screenshot),
  // NOT pushed as a separate user message — prevents two consecutive user messages
  // which violates the Anthropic API's alternating-role requirement.
  const taskPreamble = contextPrefix + task
  const messages: Anthropic.MessageParam[] = []
  let totalInputTokens = 0
  let totalOutputTokens = 0
  let totalCacheWriteTokens = 0
  let totalCacheReadTokens = 0
  let totalCostUSD = 0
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
  const selectorCache = new Map<string, any>()
  const SELECTOR_CACHE_MAX = 150
  // Hoisted so catch block can reference them for lesson distillation
  let avgTokensFromHistory = 0
  let maxAttemptsUsed = 0
  let lastStepToolSequence: string[] = []

  try {
    const taskUrl = task.match(/https?:\/\/[^\s]+/)?.[0]
    if (taskUrl) {
      const normalizedTaskUrl = taskUrl.startsWith('http') ? taskUrl : `https://${taskUrl}`
      await page
        .goto(normalizedTaskUrl, { waitUntil: 'domcontentloaded', timeout: 10000 })
        .catch(() => {})
      await waitForPageLoad(page)
      memory.targetUrl = normalizedTaskUrl
      memory.currentUrl = page.url()
    }

    const initShot = await takeScreenshot(page)
    if (initShot) send('agent:step', { runId, type: 'screenshot', data: initShot })

    const targetHostname = (() => {
      try {
        return new URL(task.match(/https?:\/\/[^\s]+/)?.[0] ?? '').hostname
      } catch {
        return ''
      }
    })()

    const recentRuns = targetHostname
      ? (dbAll(
          `SELECT input, output, status, tokens_input, tokens_output, failure_summary FROM agent_runs
           WHERE agent_id = ? AND status IN ('completed','error')
           ORDER BY created_at DESC LIMIT 5`,
          [agentId]
        ) as any[]).filter((r: any) =>
          (r.input ?? '').toLowerCase().includes(targetHostname.split('.')[0])
        )
      : []

    const historyContext =
      recentRuns.length
        ? recentRuns
            .map((r: any, i: number) => {
              const tokens = (r.tokens_input ?? 0) + (r.tokens_output ?? 0)
              const tokenStr = tokens > 0 ? ` [${tokens} tokens]` : ''
              const failStr = r.failure_summary
                ? ` | Why it failed: ${r.failure_summary.slice(0, 120)}`
                : ''
              return `Run ${i + 1} [${r.status}]${tokenStr}: "${r.input?.slice(0, 80)}" → ${r.output?.slice(0, 100)}${failStr}`
            })
            .join('\n')
        : null

    avgTokensFromHistory =
      recentRuns.length > 0
        ? recentRuns.reduce(
            (s: number, r: any) => s + (r.tokens_input ?? 0) + (r.tokens_output ?? 0),
            0
          ) / recentRuns.length
        : 0

    const planLessons = getRelevantLessons(agentId, targetHostname, task, 10)
    const lessonsContext =
      planLessons.length > 0
        ? planLessons.map((l, i) => `${i + 1}. ${l}`).join('\n')
        : null

    const plan = await generatePlan(
      client,
      task,
      initShot,
      controller.signal,
      lastTaskContext ?? null,
      historyContext,
      lessonsContext
    )
    send('agent:planUpdate', { runId, plan: { ...plan } })

    // Fix #1: 'scroll' removed from skipShot so agent sees page after scrolling
    const skipShot = new Set([
      'extract_content',
      'append_memory',
      'mark_step_done',
      'wait_for',
      'code_editor_read',
      'type',
      'capture_test_output',
      'capture_console',
      'code_editor_get_language',
      'browser_run_js'
    ])
    const recoveredSteps = new Set<number>()

    for (let stepIdx = 0; stepIdx < plan.steps.length; stepIdx++) {
      if (controller.signal.aborted) break
      plan.steps[stepIdx].status = 'active'
      plan.currentStepIndex = stepIdx
      send('agent:planUpdate', { runId, plan: { ...plan } })

      const hasCodeEditor = await page
        .locator('.monaco-editor, .cm-editor, .CodeMirror')
        .first()
        .isVisible({ timeout: 500 })
        .catch(() => false)
      const MAX_ATTEMPTS_PER_STEP = hasCodeEditor ? 20 : 15
      let stepComplete = false
      let stepShot = await takeScreenshot(page)
      let lastSentShotHash = ''   // dedup: skip screenshot when page hasn't changed
      let prevAttemptHadCodeTool = false
      let detectedLanguage: string | undefined
      let stepMaxAttempts = 0
      const stepToolSequence: string[] = []
      // Loop detection: track each attempt's tool sequence as a comma-joined key
      const recentAttemptKeys: string[] = []
      // URL-based loop detection: track last N URLs navigated to
      const recentNavigatedUrls: string[] = []

      // Cache per-step values that don't change across retry attempts
      const currentHostname = getHostname(memory.currentUrl || page.url())
      const platformHint = getPlatformHint(memory.currentUrl || page.url())
      const filteredLessons = (() => {
        const stepQuery = `${plan.steps[stepIdx].description} ${task}`
        const db = getRelevantLessons(agentId, currentHostname, stepQuery, 3)
        return db.length > 0 ? db : filterLessons(learnedLessons, currentHostname)
      })()

      if (hasCodeEditor) {
        try {
          const langRaw = await page.evaluate(() => {
            const monacoEditors = (window as any).monaco?.editor?.getEditors?.()
            if (monacoEditors && monacoEditors.length > 0) {
              const model = monacoEditors[0].getModel()
              if (model) return model.getLanguageId()
            }
            const cmEl = document.querySelector('.cm-editor')
            if (cmEl) {
              const classes = Array.from(cmEl.classList)
              const langClass = classes.find(
                (c) => c.startsWith('cm-lang-') || c.startsWith('language-')
              )
              if (langClass)
                return langClass.replace('cm-lang-', '').replace('language-', '')
            }
            return null
          })
          const normalizeMap: Record<string, string> = {
            cpp: 'cpp',
            'c++': 'cpp',
            python: 'python',
            python3: 'python',
            java: 'java',
            javascript: 'javascript',
            typescript: 'typescript',
            js: 'javascript',
            ts: 'typescript'
          }
          if (langRaw) detectedLanguage = normalizeMap[langRaw.toLowerCase()] ?? langRaw.toLowerCase()
        } catch {}
      }

      // Build the stable system-prompt block once per step so Anthropic's
      // prompt cache can hit on all retry attempts within this step.
      const staticSystem = buildStepStaticSystem(
        baseSystem, platformHint, filteredLessons, detectedLanguage
      )

      for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_STEP && !stepComplete; attempt++) {
        if (controller.signal.aborted) break
        stepMaxAttempts = Math.max(stepMaxAttempts, attempt + 1)

        const dynamicSystem = buildStepDynamicSystem(plan, stepIdx, memory, attempt)

        const pageText = await page
          .evaluate(
            () =>
              Array.from(
                document.querySelectorAll('a, button, input, h1, h2, label, [role]')
              )
                .map(
                  (el) =>
                    (el as HTMLElement).getAttribute?.('placeholder')?.trim() ||
                    (el as HTMLElement).textContent?.trim() ||
                    ''
                )
                .filter((t) => t.length > 0 && t.length < 100)
                .slice(0, 50)
                .join(' | ')
          )
          .catch(() => '')

        const doneCriteria = plan.steps[stepIdx].doneCriteria ?? ''
        const needsScreenshot =
          attempt > 0 ||
          pageText.length < 100 ||
          /visible|appear|shown|color|image|icon|screenshot/i.test(doneCriteria)

        // Dedup: only include screenshot if it changed since we last sent one to Claude
        const currentShotHash = stepShot
          ? createHash('md5').update(stepShot).digest('hex')
          : ''
        const shotChanged = currentShotHash !== lastSentShotHash
        const includeScreenshot = needsScreenshot && !!stepShot && shotChanged

        const stepContextText =
          attempt === 0
            ? `Browser state — execute step ${stepIdx + 1} of ${plan.totalSteps}: "${plan.steps[stepIdx].description}"`
            : `Browser state after last action (attempt ${attempt + 1}). Continue step ${stepIdx + 1}: "${plan.steps[stepIdx].description}"`

        // Sanitize the persistent messages array BEFORE spreading into currentMessages.
        // This catches any corruption from a previous iteration that broke mid-loop.
        sanitizeMessages(messages)

        // On the first call, fold the task preamble into the user message so we
        // don't produce two consecutive user messages (which violates the API).
        const isFirstMessage = messages.length === 0
        const textParts: string[] = []
        if (isFirstMessage) textParts.push(taskPreamble + '\n\n')
        if (!includeScreenshot && pageText.length >= 100) textParts.push(`Page interactive elements: ${pageText}\n\n`)
        textParts.push(stepContextText)

        const currentMessages: Anthropic.MessageParam[] = [
          ...messages,
          {
            role: 'user',
            content: [
              ...(includeScreenshot
                ? [
                    {
                      type: 'image' as const,
                      source: {
                        type: 'base64' as const,
                        media_type: 'image/jpeg' as const,
                        data: stepShot
                      }
                    }
                  ]
                : []),
              {
                type: 'text' as const,
                text: textParts.join('')
              }
            ]
          }
        ]
        if (includeScreenshot) lastSentShotHash = currentShotHash

        // Drain pending user messages but do NOT push them into the messages
        // array yet — they must go AFTER the next tool_result to avoid breaking
        // the Anthropic API contract (tool_use must be immediately followed by
        // tool_result).  We stash them and inject after tool results are appended.
        let deferredUserMessages: string[] = []
        let hadUserMessages = false
        if (pendingUserMessages.length > 0) {
          hadUserMessages = true
          const incoming = pendingUserMessages.splice(0)
          for (const msg of incoming) {
            memory.notes = [...memory.notes.slice(-9), `[USER] ${msg}`]
            deferredUserMessages.push(msg)
            send('agent:step', { runId, type: 'user_message', data: msg })
            const insertIdx = stepIdx + 1
            const newStep: PlanStep = {
              index: insertIdx + 1,
              description: msg,
              doneCriteria: 'The user instruction has been completed.',
              status: 'pending'
            }
            plan.steps = [
              ...plan.steps.slice(0, insertIdx),
              newStep,
              ...plan.steps.slice(insertIdx).map((s) => ({ ...s, index: s.index + 1 }))
            ]
            plan.totalSteps = plan.steps.length
            send('agent:planUpdate', { runId, plan: { ...plan } })
          }
        }

        if (controller.signal.aborted) break

        if (pausedRuns.has(runId)) {
          send('agent:step', { runId, type: 'thinking', data: 'Paused — waiting for your command…' })
          await Promise.race([
            new Promise<void>((resolve) => {
              resumeResolvers.set(runId, resolve)
            }),
            new Promise<void>((_, reject) => {
              controller.signal.addEventListener(
                'abort',
                () => reject(new DOMException('AbortError', 'AbortError')),
                { once: true }
              )
            })
          ]).catch((e) => {
            if (!(e instanceof DOMException && e.name === 'AbortError')) throw e
          })
          pausedRuns.delete(runId)
        }

        if (controller.signal.aborted) break

        const descWordCount = plan.steps[stepIdx].description.split(/\s+/).length
        const isSimpleStep =
          !prevAttemptHadCodeTool &&
          descWordCount <= 8 &&
          !/login|fill|submit|password|search|type|input|code|editor|write/i.test(
            plan.steps[stepIdx].description
          )
        // Use Sonnet for: complex/code first attempts, or after 3 failed attempts.
        // Haiku handles simple steps and the first two retries of any step well
        // enough — escalating at attempt >= 2 was too aggressive for navigation steps.
        const model =
          prevAttemptHadCodeTool || (attempt === 0 && !isSimpleStep) || attempt >= 3
            ? 'claude-sonnet-4-6'
            : 'claude-haiku-4-5-20251001'

        // ── Prompt caching ──────────────────────────────────────────────────
        // Two-block system: the stable block (base + platform + lessons) is
        // identical across all retry attempts for this step → cache hit from
        // attempt 2 onward.  The dynamic block (step index, memory, attempt
        // number) changes each call and is intentionally not cached.
        const systemCached = [
          { type: 'text' as const, text: staticSystem, cache_control: { type: 'ephemeral' as const } },
          { type: 'text' as const, text: dynamicSystem }
        ]
        const toolsCached = [
          ...tools.slice(0, -1),
          { ...tools[tools.length - 1], cache_control: { type: 'ephemeral' as const } }
        ] as Anthropic.Tool[]

        // ── Last-line-of-defense: validate message array before API call ───
        sanitizeMessages(currentMessages)

        // ── Streaming: stream text chunks to UI in real-time ────────────────
        const stream = client.messages.stream(
          { model, max_tokens: 4096, system: systemCached as Anthropic.TextBlockParam[], tools: toolsCached, messages: currentMessages },
          { signal: controller.signal }
        )

        stream.on('text', (text: string) => {
          send('agent:step', { runId, type: 'thinking_delta', data: text })
        })

        const response = await stream.finalMessage()

        const cacheWrite = (response.usage as any).cache_creation_input_tokens ?? 0
        const cacheRead  = (response.usage as any).cache_read_input_tokens  ?? 0
        totalInputTokens      += response.usage.input_tokens
        totalOutputTokens     += response.usage.output_tokens
        totalCacheWriteTokens += cacheWrite
        totalCacheReadTokens  += cacheRead
        totalCostUSD          += calcCost(model, response.usage.input_tokens, response.usage.output_tokens, cacheWrite, cacheRead)
        send('agent:tokenUpdate', {
          runId,
          tokensIn:   totalInputTokens,
          tokensOut:  totalOutputTokens,
          cacheWrite: totalCacheWriteTokens,
          cacheRead:  totalCacheReadTokens,
          costUSD:    totalCostUSD
        })

        for (const block of response.content) {
          if (block.type === 'text' && block.text && hadUserMessages) {
            send('agent:step', { runId, type: 'agent_reply', data: block.text })
            hadUserMessages = false
          }
        }

        const toolUses = response.content.filter((b) => b.type === 'tool_use') as Anthropic.ToolUseBlock[]
        // Use stop_details (SDK v0.82+) for better decision-making
        const stopDetails = (response as any).stop_details
        const stoppedByMaxTokens = stopDetails?.type === 'max_tokens' || response.stop_reason === 'max_tokens'
        if (stoppedByMaxTokens) {
          send('agent:step', { runId, type: 'thinking', data: 'Response was truncated (max tokens). Continuing with available tool calls or retrying...' })
        }
        if (toolUses.length === 0 || response.stop_reason === 'end_turn') break

        const PARALLEL_SAFE = new Set([
          'extract_content', 'capture_console', 'capture_test_output',
          'code_editor_read', 'code_editor_get_language', 'get_saved_credentials', 'append_memory'
        ])
        // Read-only tools that produce identical output when called consecutively
        // with no state-changing tool in between. Deduplicate to save turns.
        const READ_ONLY_DEDUP = new Set([
          'extract_content', 'capture_console', 'capture_test_output',
          'code_editor_read', 'code_editor_get_language', 'list_frames', 'list_interactive_elements'
        ])
        const toolResults: any[] = []
        let lastToolName = ''
        let lastToolResult = ''
        let lastToolInputKey = ''
        for (const toolUse of toolUses) {
          const input = toolUse.input as Record<string, any>
          let result: any = 'ok'
          // Skip redundant back-to-back read-only calls — same tool, same input,
          // nothing changed in between. Return cached result immediately.
          const toolInputKey = JSON.stringify(input)
          if (
            READ_ONLY_DEDUP.has(toolUse.name) &&
            toolUse.name === lastToolName &&
            toolInputKey === lastToolInputKey
          ) {
            toolResults.push({ type: 'tool_result', tool_use_id: toolUse.id, content: `[same as previous ${toolUse.name} result — no state change since last call] ${lastToolResult}` })
            continue
          }
          send('agent:step', { runId, type: toolUse.name, data: input })
          stepToolSequence.push(toolUse.name)

          try {
            if (toolUse.name === 'navigate') {
              const url = String(input.url)
              const normalized = url.startsWith('http') ? url : `https://${url}`
              // URL loop detection: if the same URL has been navigated to 3 times in the
              // last 6 navigations without a step completing, the agent is cycling.
              recentNavigatedUrls.push(normalized)
              if (recentNavigatedUrls.length > 6) recentNavigatedUrls.shift()
              const urlCount = recentNavigatedUrls.filter(u => u === normalized).length
              if (urlCount >= 3) {
                send('agent:step', { runId, type: 'thinking', data: `URL loop detected — navigated to ${normalized} ${urlCount}× without progress. Forcing recovery.` })
                break
              }
              await page.goto(normalized, { waitUntil: 'domcontentloaded', timeout: 15000 })
              await waitForPageLoad(page)
              memory.currentUrl = page.url()
              if (!memory.targetUrl) memory.targetUrl = normalized
              result = `Navigated to ${normalized}`
            } else if (toolUse.name === 'click') {
              const cx = Number(input.x)
              const cy = Number(input.y)
              if (isNaN(cx) || isNaN(cy)) {
                result = `Error: click received invalid coordinates x=${JSON.stringify(input.x)} y=${JSON.stringify(input.y)} — both must be numbers. Use list_interactive_elements to find the correct element instead.`
                toolResults.push({ type: 'tool_result', tool_use_id: toolUse.id, content: result })
                continue
              }
              const urlBeforeClick = page.url()
              await page.mouse.click(cx, cy)
              // Wait up to 3 s for domcontentloaded — login submits and post-auth redirects
              // often take 1–3 s; 500 ms was too short and caused the agent to screenshot
              // the intermediate redirect page instead of the final destination.
              await page.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {})
              if (page.url() !== urlBeforeClick) await waitForPageLoad(page)
              memory.currentUrl = page.url()
              result = `Clicked (${cx}, ${cy})`
            } else if (toolUse.name === 'type') {
              await page.keyboard.type(String(input.text))
              result = `Typed: ${input.text}`
            } else if (toolUse.name === 'key') {
              const keyStr = String(input.key)
              const urlBefore = page.url()
              await page.keyboard.press(keyStr)
              if (keyStr === 'Return' || keyStr === 'Enter') {
                await waitForPageLoad(page)
              }
              memory.currentUrl = page.url()
              if (memory.currentUrl !== urlBefore) {
                const shot = await takeScreenshot(page)
                if (shot) stepShot = shot
                if (shot) send('agent:step', { runId, type: 'screenshot', data: shot })
              }
              result = `Pressed: ${keyStr}`
            } else if (toolUse.name === 'scroll') {
              const amount = Number(input.amount ?? 400)
              const delta = input.direction === 'down' ? amount : -amount
              // Primary: JS scrollBy on main window — always works regardless of mouse position
              await page.evaluate((d) => window.scrollBy({ top: d, behavior: 'instant' }), delta)
              // Secondary: mouse wheel at viewport center for custom scroll containers
              const vp = page.viewportSize()
              const cx = vp ? Math.round(vp.width / 2) : 640
              const cy = vp ? Math.round(vp.height / 2) : 400
              await page.mouse.move(cx, cy)
              await page.mouse.wheel(0, delta)
              // Settle time so scroll animations finish before screenshot is taken
              await page.waitForTimeout(150)
              result = `Scrolled ${input.direction} ${amount}px`
            } else if (toolUse.name === 'run_js') {
              try {
                const jsResult = await page.evaluate((code: string) => {
                  try {
                    const fn = new Function(code)
                    const r = fn()
                    return r !== undefined ? String(r) : 'ok (no return value)'
                  } catch (e: any) {
                    return `JS Error: ${e.message}`
                  }
                }, String(input.code))
                result = jsResult ?? 'ok'
              } catch (err: any) {
                result = `evaluate failed: ${err.message}`
              }
            } else if (toolUse.name === 'extract_content') {
              const content = await extractFullPageContent(page)
              result = content
            } else if (toolUse.name === 'click_element') {
              const nth = Number(input.nth ?? 0)
              const clickSemanticKey = String(
                input.label ?? input.text ?? input.role ?? input.testid ?? input.placeholder ?? ''
              )
              const clickUrlKey = page.url().split(/[?#]/)[0]
              const clickCacheKey = `${clickUrlKey}::click::${clickSemanticKey}`
              const cachedClickInput = clickSemanticKey ? selectorCache.get(clickCacheKey) : undefined
              let locator = resolveLocator(page, cachedClickInput ?? input)
              if (!locator && cachedClickInput) locator = resolveLocator(page, input)
              let matchedFrameName = ''
              if (!locator) {
                const frameSnapshot = page.frames().slice(1)
                for (let fi = 0; fi < frameSnapshot.length; fi++) {
                  const frame = frameSnapshot[fi]
                  const fl = resolveLocatorInFrame(frame, input)
                  if (fl && (await fl.first().isVisible({ timeout: 2000 }).catch(() => false))) {
                    locator = fl
                    matchedFrameName = frame.name() || frame.url() || `frame[${fi + 1}]`
                    break
                  }
                }
              }
              if (locator) {
                const urlBeforeClickEl = page.url()
                await locator.nth(nth).click({ timeout: 6000 })
                // If a navigation started immediately, wait for it to settle.
                // If no URL change yet, give it 1.5 s in case the navigation fires
                // asynchronously (SPA route change, form submission redirect, etc.).
                if (page.url() !== urlBeforeClickEl) {
                  await waitForPageLoad(page)
                } else {
                  await page.waitForURL((u) => u.toString() !== urlBeforeClickEl, { timeout: 1500 }).catch(() => {})
                  if (page.url() !== urlBeforeClickEl) await waitForPageLoad(page)
                }
                memory.currentUrl = page.url()
                const label = String(
                  input.label ?? input.role ?? input.testid ?? input.text ?? 'element'
                )
                memory.clickedElements = [...memory.clickedElements.slice(-9), label]
                if (clickSemanticKey) {
                  if (selectorCache.size >= SELECTOR_CACHE_MAX) { const k = selectorCache.keys().next().value; if (k !== undefined) selectorCache.delete(k) }
                  selectorCache.set(clickCacheKey, input)
                }
                result = `Clicked element: ${label}` +
                  (matchedFrameName ? ` (in frame: name="${matchedFrameName}")` : '')
              } else {
                result = 'Error: no element selector provided to click_element'
              }
            } else if (toolUse.name === 'fill_field') {
              const fillSemanticKey = String(
                input.label ?? input.placeholder ?? input.testid ?? input.text ?? ''
              )
              const fillUrlKey = page.url().split(/[?#]/)[0]
              const fillCacheKey = `${fillUrlKey}::fill::${fillSemanticKey}`
              const cachedFillInput = fillSemanticKey ? selectorCache.get(fillCacheKey) : undefined
              let locator = resolveLocator(page, cachedFillInput ?? input)
              if (!locator && cachedFillInput) locator = resolveLocator(page, input)
              let matchedFrameName = ''
              if (!locator) {
                const frameSnapshot = page.frames().slice(1)
                for (let fi = 0; fi < frameSnapshot.length; fi++) {
                  const frame = frameSnapshot[fi]
                  const fl = resolveLocatorInFrame(frame, input)
                  if (fl && (await fl.first().isVisible({ timeout: 2000 }).catch(() => false))) {
                    locator = fl
                    matchedFrameName = frame.name() || frame.url() || `frame[${fi + 1}]`
                    break
                  }
                }
              }
              if (locator) {
                await locator.first().fill(String(input.value), { timeout: 6000 })
                const fieldName = String(
                  input.label ?? input.placeholder ?? input.testid ?? input.text ?? 'field'
                )
                memory.filledFields[fieldName] = String(input.value)
                if (fillSemanticKey) {
                  if (selectorCache.size >= SELECTOR_CACHE_MAX) { const k = selectorCache.keys().next().value; if (k !== undefined) selectorCache.delete(k) }
                  selectorCache.set(fillCacheKey, input)
                }
                result = `Filled "${fieldName}" with: ${input.value}` +
                  (matchedFrameName ? ` (in frame: name="${matchedFrameName}")` : '')
              } else {
                result = 'Error: no field selector provided to fill_field'
              }
            } else if (toolUse.name === 'wait_for') {
              const timeout = Number(input.timeout_ms ?? 5000)
              send('agent:step', { runId, type: 'wait', data: input })
              try {
                if (input.selector) {
                  await page.waitForSelector(String(input.selector), { timeout })
                } else if (input.text) {
                  await page
                    .getByText(String(input.text), { exact: false })
                    .first()
                    .waitFor({ timeout })
                } else {
                  const locator = resolveLocator(page, input)
                  if (locator) await locator.first().waitFor({ timeout })
                }
                result = 'Element found'
              } catch {
                let foundInFrame = false
                let matchedFrameName = ''
                const frameSnapshot = page.frames().slice(1)
                for (let fi = 0; fi < frameSnapshot.length; fi++) {
                  const frame = frameSnapshot[fi]
                  try {
                    const fl = resolveLocatorInFrame(frame, input)
                    if (fl) {
                      await fl.first().waitFor({ timeout: Math.min(timeout, 2000) })
                      foundInFrame = true
                      matchedFrameName = frame.name() || frame.url() || `frame[${fi + 1}]`
                      break
                    }
                  } catch {}
                }
                result = foundInFrame
                  ? `Element found (in frame: name="${matchedFrameName}")`
                  : 'Element not found within timeout'
              }
            } else if (toolUse.name === 'handle_popup') {
              result = await dismissPopup(page)
            } else if (toolUse.name === 'mark_step_done') {
              if (stepIdx < 0 || stepIdx >= plan.steps.length) {
                result = `Error: stepIdx ${stepIdx} out of bounds (plan has ${plan.steps.length} steps)`
                toolResults.push({ type: 'tool_result', tool_use_id: toolUse.id, content: result })
                continue
              }
              // Validate step_number if agent provided it — catches self-reporting drift
              if (input.step_number !== undefined) {
                const reportedStep = Number(input.step_number)
                if (!isNaN(reportedStep) && reportedStep !== stepIdx + 1) {
                  send('agent:step', { runId, type: 'thinking', data: `Warning: agent reported step_number=${reportedStep} but current step is ${stepIdx + 1}. Marking correct step.` })
                }
              }
              plan.steps[stepIdx].status = 'done'
              stepComplete = true
              send('agent:planUpdate', { runId, plan: { ...plan } })
              send('agent:step', {
                runId,
                type: 'mark_step_done',
                data: { step: stepIdx + 1, verified_by: input.verified_by }
              })
              result = `Step ${stepIdx + 1} done: ${input.verified_by}`
              const nextIdx = stepIdx + 1
              if (nextIdx < plan.steps.length && activeBreakpoints.has(nextIdx)) {
                const bpReason = `Breakpoint before step ${nextIdx + 1}: "${plan.steps[nextIdx]?.description}"`
                send('agent:humanNeeded', { runId, reason: bpReason })
                await new Promise<void>((resolve) => {
                  resumeResolvers.set(runId, resolve)
                })
              }
            } else if (toolUse.name === 'append_memory') {
              const note = String(input.note)
              memory.notes = [...memory.notes.slice(-9), note]
              if (/logged.?in|signed.?in|authenticated/i.test(note))
                memory.loginState = 'logged_in'
              if (/logged.?out|sign.?out|session.?expired/i.test(note))
                memory.loginState = 'logged_out'
              send('agent:step', { runId, type: 'memory_update', data: { ...memory } })
              result = 'Memory updated'
            } else if (toolUse.name === 'complete') {
              const resultStr = String(input.result)
              if (resultStr === '__CAPTCHA_DETECTED__') {
                memory.captchaDetected = true
                send('agent:humanNeeded', {
                  runId,
                  reason:
                    'CAPTCHA or bot-check detected. Please solve it manually in the browser window, then click Resume.'
                })
                await new Promise<void>((resolve) => {
                  resumeResolvers.set(runId, resolve)
                })
                memory.captchaDetected = false
                memory.notes = [
                  ...memory.notes.slice(-9),
                  'CAPTCHA solved by user — continuing'
                ]
                send('agent:step', { runId, type: 'memory_update', data: { ...memory } })
                result = 'Resumed after CAPTCHA solved'
              } else {
                finalResult = resultStr
                send('agent:step', { runId, type: 'complete', data: finalResult })
                const finalShot = await takeScreenshot(page)
                if (finalShot) send('agent:step', { runId, type: 'screenshot', data: finalShot })
                const summary = await generateTaskSummary(
                  client,
                  task,
                  plan,
                  finalResult,
                  controller.signal
                )
                send('agent:step', { runId, type: 'outcome', data: summary })
                saveSettings({
                  lastTaskContext: {
                    task,
                    url: memory.currentUrl || memory.targetUrl || '',
                    summary,
                    completedAt: new Date().toISOString()
                  }
                })
                try {
                  const successLesson = await distillLesson(
                    client,
                    `This task step SUCCEEDED. Distill a single reusable lesson about what worked — the navigation pattern, interaction approach, selector, or strategy — for future runs on this site.\nTool sequence: [${stepToolSequence.join(' → ')}]\n\nMessages: ${JSON.stringify(messages.slice(-4))}`,
                    controller.signal
                  )
                  if (successLesson)
                    persistLessonDB(
                      agentId,
                      successLesson,
                      getHostname(memory.currentUrl) || '',
                      'success'
                    )
                } catch {}
                const latency = Date.now() - startTime
                dbRun(
                  'UPDATE agent_runs SET output=?,status=?,tokens_input=?,tokens_output=?,tokens_cache_write=?,tokens_cache_read=?,cost_usd=?,latency_ms=? WHERE id=?',
                  [
                    summary,
                    'completed',
                    totalInputTokens,
                    totalOutputTokens,
                    totalCacheWriteTokens,
                    totalCacheReadTokens,
                    totalCostUSD,
                    latency,
                    runId
                  ]
                )
                send('agent:taskComplete', {
                  runId,
                  tokensIn:   totalInputTokens,
                  tokensOut:  totalOutputTokens,
                  cacheWrite: totalCacheWriteTokens,
                  cacheRead:  totalCacheReadTokens,
                  costUSD:    totalCostUSD,
                  latency
                })
                ipcMain.emit('_internal:agentComplete', null, { runId })
                if (getSettings().enableWorkflowLearning) {
                  try { learnFromBrowserRun(event, { agentId, task, summary, latencyMs: latency, memory }) } catch (err) { console.warn('[learnFromBrowserRun] failed:', err) }
                }
                if (!isCDPMode) {
                  await context.close().catch(() => {})
                  await browser.close().catch(() => {})
                }
                activeContext = null
                activeBrowser = null
                isCDPMode = false
                return
              }
            } else if (toolUse.name === 'request_human_verification') {
              const reason = String(input.reason || 'Human verification required — waiting for you to complete it in the browser window.')
              send('agent:step', { runId, type: 'thinking', data: `[2FA / verification] ${reason}` })
              // Suspend the task-level timeout while waiting for 2FA/verification —
              // the agent does NOT fully pause; it flows directly into
              // waitForAuthCompletion which watches for page redirects automatically.
              pauseTimeout()
              if (controller.signal.aborted) break

              // ── Helper: safely switch page with listener management ──────
              // Bug #1 fix: added `force` parameter — when true, re-registers listeners
              // and refreshes memory.currentUrl even when newPage === page (same reference).
              // This handles the case where the auth page itself SPA-navigated to the final
              // URL, so switchToPage would otherwise bail without updating state.
              const switchToPage = (newPage: playwright.Page, reason: string, force = false) => {
                if (newPage.isClosed()) return
                if (!force && newPage === page) return
                try { page.off('load', onNavigate) } catch {}
                try { page.removeAllListeners('framenavigated') } catch {}
                // When force-resyncing on the same page reference, also clean up the
                // dialog listener to avoid stacking multiple accept() handlers.
                if (force && newPage === page) {
                  try { page.removeAllListeners('dialog') } catch {}
                }
                page = newPage
                page.on('dialog', async (dialog) => { await dialog.accept().catch(() => {}) })
                page.on('load', onNavigate)
                page.on('framenavigated', (frame) => {
                  if (frame === page.mainFrame()) onNavigate()
                })
                memory.currentUrl = page.url()
                send('browser:urlChange', { url: page.url() })
                send('agent:step', { runId, type: 'thinking', data: reason })
              }

              // ── Helper: find the best live page from context ─────────────
              const findBestLivePage = (): playwright.Page => {
                try {
                  const livePages = context.pages().filter(p => !p.isClosed())
                  return (
                    livePages.find(p => { try { return !isStrictAuthUrl(p.url()) && p.url() !== 'about:blank' } catch { return false } }) ??
                    livePages.find(p => { try { return p.url() !== 'about:blank' } catch { return false } }) ??
                    page
                  )
                } catch { return page }
              }

              // ── Detect if this is a Google OAuth flow ────────────────────
              const isGoogleAuthFlow = (() => {
                try {
                  const allPages = context.pages().filter(p => !p.isClosed())
                  return allPages.some(p => {
                    try { return /accounts\.google\.com/i.test(p.url()) } catch { return false }
                  })
                } catch { return false }
              })()

              if (isGoogleAuthFlow) {
                // ── Google OAuth: use the robust performGoogleAuth pipeline ─
                // This handles popup detection, 2FA completion, full redirect
                // chain tracking, post-login interstitials, and auth verification.
                send('agent:step', { runId, type: 'thinking', data: 'Detected Google OAuth — using full auth pipeline' })
                const targetDomain = (() => {
                  try {
                    // Find the non-auth page to extract the target domain
                    const mainUrl = memory.targetUrl || memory.currentUrl || ''
                    if (mainUrl) return new URL(mainUrl).hostname
                  } catch {}
                  return undefined
                })()

                // Bug #3 fix: snapshot all page URLs before auth so we can detect which
                // page navigated away from its pre-auth URL (covers cases where a popup
                // closed and the original page hasn't navigated yet — URL-match alone misses it).
                const preAuthPageUrls: Map<playwright.Page, string> = new Map(
                  (() => { try { return context.pages().filter(p => !p.isClosed()) } catch { return [] as playwright.Page[] } })()
                    .map(p => [p, (() => { try { return p.url() } catch { return '' } })()] as [playwright.Page, string])
                )

                try {
                  const googleResult = await performGoogleAuth(page, context, null, task, {
                    targetDomain,
                    agentId,
                  })

                  // Find the page that landed on the authenticated URL
                  if (googleResult.success && googleResult.finalAuthenticatedUrl) {
                    const allPages = (() => { try { return context.pages().filter(p => !p.isClosed()) } catch { return [] as playwright.Page[] } })()
                    // Bug #1 fix: use origin+pathname matching instead of exact URL equality
                    // so SPA hash/query-string changes after redirect don't break the lookup.
                    const safeOriginPath = (href: string): string => {
                      try { const u = new URL(href); return u.origin + u.pathname } catch { return href }
                    }
                    const targetOPath = safeOriginPath(googleResult.finalAuthenticatedUrl)
                    const landedPage = allPages.find(p => {
                      try { return safeOriginPath(p.url()) === targetOPath } catch { return false }
                    })
                    if (landedPage && landedPage !== page) {
                      switchToPage(landedPage, `Google auth complete — switched to: ${landedPage.url()}`)
                    } else {
                      // URL match failed or landedPage === page (SPA-navigated same tab).
                      // Bug #1 fix: use force=true so listeners + memory.currentUrl are
                      // refreshed even when findBestLivePage() returns the current page ref.
                      // Bug #3 fix: also check for pages that navigated away from their pre-auth
                      // URL — covers the case where a popup closed and the original page hasn't
                      // fully settled yet, making URL-match and cookie checks unreliable.
                      const changedPage = (() => {
                        try {
                          for (const [p, oldUrl] of preAuthPageUrls) {
                            if (p.isClosed()) continue
                            try {
                              const cur = p.url()
                              if (!isStrictAuthUrl(cur) && cur !== 'about:blank' && cur !== oldUrl) return p
                            } catch { /* non-fatal */ }
                          }
                        } catch { /* non-fatal */ }
                        return undefined
                      })()
                      if (changedPage && changedPage !== page) {
                        switchToPage(changedPage, `Google auth complete — switched to navigated page: ${changedPage.url()}`)
                      } else {
                        const best = findBestLivePage()
                        switchToPage(best, `Google auth complete — switched to best page: ${best.url()}`, /* force */ best === page)
                      }
                    }
                    memory.loginState = 'logged_in'
                  } else {
                    // Auth pipeline failed — recover gracefully
                    console.warn(`[browser.service] performGoogleAuth failed: ${googleResult.error ?? 'unknown'}`)
                    send('agent:step', { runId, type: 'thinking', data: `Google auth pipeline issue: ${googleResult.error ?? 'unknown'} — recovering` })
                    // Bug #3 fix: prefer page that navigated since auth started over arbitrary best
                    const changedFallback = (() => {
                      try {
                        for (const [p, oldUrl] of preAuthPageUrls) {
                          if (p.isClosed()) continue
                          try {
                            const cur = p.url()
                            if (!isStrictAuthUrl(cur) && cur !== 'about:blank' && cur !== oldUrl) return p
                          } catch { /* non-fatal */ }
                        }
                      } catch { /* non-fatal */ }
                      return undefined
                    })()
                    const best = changedFallback ?? findBestLivePage()
                    if (best !== page) switchToPage(best, `Auth recovery — switched to: ${best.url()}`)
                  }
                } catch (err) {
                  console.warn(`[browser.service] performGoogleAuth threw: ${err instanceof Error ? err.message : String(err)}`)
                  // Fall through to find best available page
                  const best = findBestLivePage()
                  if (best !== page) switchToPage(best, `Auth error recovery — switched to: ${best.url()}`)
                }
              } else {
                // ── Non-Google auth: use twoFAWaiter with improved popup handling ─

                // Pre-auth popup recovery: switch away from closed/stuck popup
                {
                  const openPages = context.pages().filter(p => !p.isClosed())
                  const pageGone = page.isClosed() || !openPages.includes(page)
                  const authStuck = !pageGone && openPages.length > 1 && (() => {
                    try { return isStrictAuthUrl(page.url()) } catch { return false }
                  })()

                  if (pageGone || authStuck) {
                    const best =
                      openPages.find(p => p !== page && !isStrictAuthUrl(p.url())) ??
                      openPages.find(p => p !== page) ??
                      page
                    if (best !== page && !best.isClosed()) {
                      switchToPage(best, `2FA popup closed — restored to main page: ${best.url()}`)
                    }
                  }
                }

                // Determine the best page to watch for Phase 1 (prefer auth page)
                const { twoFATimeoutMs, twoFAPostLoginMs } = getAgentSettings()
                const _allCtxPages = (() => {
                  try { return context.pages().filter(p => !p.isClosed()) } catch { return [] as playwright.Page[] }
                })()
                const _authPages = _allCtxPages.filter(p => {
                  try { return isStrictAuthUrl(p.url()) } catch { return false }
                })
                const _pageToWatch = _authPages.length > 0
                  ? _authPages[0]
                  : _allCtxPages.find(p => !isStrictAuthUrl(p.url()) && p.url() !== 'about:blank') ?? page

                const _prevPage = page
                page = await waitForAuthCompletion(_pageToWatch, context, {
                  phase1TimeoutMs: twoFATimeoutMs,
                  phase2TimeoutMs: twoFAPostLoginMs,
                  runId,
                  onProgress: (info) => send('agent:twoFAProgress', info),
                })

                // If waitForAuthCompletion returned a different page, update listeners
                if (page !== _prevPage) {
                  switchToPage(page, `Auth redirect settled — now on: ${page.url()}`)
                }
              }

              // ── Post-auth page alive check ────────────────────────────────
              // After all auth flows, validate the page is alive and usable.
              // If the returned page is closed (e.g. popup that was closed),
              // find the best available live page from the browser context.
              if (page.isClosed()) {
                console.warn('[browser.service] Post-auth page is closed — scanning for live page')
                const best = findBestLivePage()
                if (best !== page) {
                  switchToPage(best, `Post-auth recovery — switched to live page: ${best.url()}`)
                }
              }

              // Second-pass popup recovery: the popup may have closed DURING
              // waitForAuthCompletion. Check again if we're stuck on an auth URL
              // while another page has already landed on the app.
              if (!page.isClosed()) {
                try {
                  const stillOnAuth = isStrictAuthUrl(page.url())
                  if (stillOnAuth) {
                    const livePages = context.pages().filter(p => !p.isClosed() && p !== page)
                    const appPage = livePages.find(p => {
                      try { return !isStrictAuthUrl(p.url()) && p.url() !== 'about:blank' } catch { return false }
                    })
                    if (appPage) {
                      switchToPage(appPage, `Still on auth after 2FA — switched to app page: ${appPage.url()}`)
                    }
                  }
                } catch { /* non-fatal */ }
              }

              // Resume the task-level timeout now that verification is done.
              // Discard any pause request that arrived while 2FA was running.
              pausedRuns.delete(runId)
              resumeTimeout()
              // Safety net: ensure page is fully loaded before handing back to the agent.
              if (!page.isClosed()) {
                await page.waitForLoadState('load', { timeout: 8000 }).catch(() => {})
                await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {})
                await new Promise(res => setTimeout(res, 1000)) // grace period for SPA hydration
                // Bug #5 fix: re-read page.url() AFTER all waits and after a small extra delay
                // to avoid capturing an intermediate redirect URL that was current when
                // waitForLoadState resolved but was superseded by a client-side navigation.
                await new Promise(res => setTimeout(res, 200))
                memory.currentUrl = page.isClosed() ? (memory.currentUrl || '') : page.url()
              } else {
                memory.currentUrl = memory.currentUrl || ''
              }
              const verifyShot = !page.isClosed() ? await takeScreenshot(page) : null
              if (verifyShot) send('agent:step', { runId, type: 'screenshot', data: verifyShot })
              result = `Verification complete. Now on: ${memory.currentUrl}. Authentication is complete — continue with the original task from this page.`
            } else if (toolUse.name === 'select_login') {
              const hrefSelectors = [
                'a[href*="login"]',
                'a[href*="signin"]',
                'a[href*="sign-in"]',
                'a[href*="auth"]',
                'a[href*="account/login"]'
              ]
              const loginTexts = ['Log in', 'Log In', 'Login', 'Sign in', 'Sign In']
              const candidates = [
                ...hrefSelectors.map((s) => ({
                  locator: page.locator(s).first(),
                  label: s
                })),
                ...loginTexts.flatMap((t) =>
                  (['link', 'button'] as const).map((r) => ({
                    locator: page.getByRole(r, { name: t }).first(),
                    label: `${r}:${t}`
                  }))
                )
              ]
              const loginResults = await Promise.allSettled(
                candidates.map(async (c) => {
                  if (await c.locator.isVisible({ timeout: 500 })) return c
                  return null
                })
              )
              const winner = loginResults.find((r) => r.status === 'fulfilled' && r.value)
              if (winner?.status === 'fulfilled' && winner.value) {
                const urlBeforeLogin = page.url()
                await winner.value.locator.click()
                // Give the login page 3 s to fully render before the agent tries
                // to interact with login fields — SPA login pages can take 2+ s
                await page.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {})
                if (page.url() !== urlBeforeLogin) await waitForPageLoad(page)
                memory.currentUrl = page.url()
                result = `Clicked: ${winner.value.label}`
              } else {
                result = 'No login link or button found on this page'
              }
            } else if (toolUse.name === 'get_saved_credentials') {
              // Escape SQL LIKE wildcards so user-supplied domain can't manipulate the pattern
              const domain = String(input.domain || '').toLowerCase().replace(/[%_\\]/g, '\\$&')
              let creds = dbAll(
                "SELECT username, password FROM site_credentials WHERE LOWER(site_url) LIKE ? ESCAPE '\\' LIMIT 1",
                [`%${domain}%`]
              ) as { username: string; password: string }[]
              if (creds.length === 0) {
                // fallback: match by site_name
                creds = dbAll(
                  "SELECT username, password FROM site_credentials WHERE LOWER(site_name) LIKE ? ESCAPE '\\' LIMIT 1",
                  [`%${domain}%`]
                ) as { username: string; password: string }[]
              }
              if (creds.length > 0) {
                result = JSON.stringify({
                  username: creds[0].username,
                  password: creds[0].password
                })
              } else {
                result = 'no credentials found'
              }
            } else if (toolUse.name === 'perform_login') {
              const loginRes = await performLogin(
                page,
                {
                  username: String(input.username ?? ''),
                  password: String(input.password ?? '')
                },
                {
                  agentId,
                  hostname: String(input.hostname ?? getHostname(page.url()) ?? ''),
                  debug: false,
                  maxRetries: 2
                }
              )
              if (loginRes.success) {
                // After submit the browser goes through a redirect chain (session cookie
                // issuance → 302 → dashboard). Wait for the chain to settle before
                // snapshotting — otherwise the agent screenshots the intermediate
                // callback URL and loses track of where it ended up.
                await waitForPageLoad(page)
                memory.loginState = 'logged_in'
              }
              memory.currentUrl = page.url()
              result = loginRes.message
            } else if (toolUse.name === 'code_editor_read') {
              const fileIdx = Number(input.file_index ?? 0)
              const editorLocator = page
                .locator('.monaco-editor, .cm-editor, .CodeMirror, .ace_editor')
                .nth(fileIdx)
              await editorLocator.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {})
              await editorLocator.click({ timeout: 2000 }).catch(() => {})
              // Check for multi-file Monaco manifest separately
              const filesInfo = await page.evaluate((idx: number) => {
                const win = window as any
                if (win.monaco?.editor) {
                  const models = win.monaco.editor.getModels()
                  if (models?.length > 1) {
                    return models.map((m: any, i: number) => ({
                      index: i,
                      label: m.uri?.path ?? `file${i}`,
                      preview: m.getValue().slice(0, 80)
                    }))
                  }
                }
                return null
              }, fileIdx)
              const content = await getEditorContent(page, fileIdx)
              if (content != null) {
                const multiFileNote = filesInfo
                  ? `\n\n[${filesInfo.length} files detected: ${filesInfo.map((f: any) => `#${f.index} ${f.label}`).join(', ')}]`
                  : ''
                // Detect fill-in-the-blank exercises where the editor API returns
                // placeholder underscores that don't reflect the visual blanks.
                // Warn the agent so it doesn't mistake "read succeeds" for "code is complete".
                const blankCount = (content.match(/___+/g) ?? []).length
                const blankWarning = blankCount > 0
                  ? `\n\n⚠ FILL-IN-THE-BLANK EXERCISE DETECTED: This editor contains ${blankCount} blank placeholder(s) marked with ___. The editor API reads the underlying template, not the filled-in visual state. Do NOT use code_editor_write to replace the whole file — the blanks are interactive fields. Instead: click directly on each ___ blank in the editor to focus it, then type the value. Use list_interactive_elements to find the blank input elements if clicking by coordinates fails.`
                  : ''
                result = content + multiFileNote + blankWarning
              } else {
                result = 'Could not read editor — no supported editor found'
              }
            } else if (toolUse.name === 'code_editor_write') {
              const code = String(input.code)
              const fileIdx = Number(input.file_index ?? 0)
              const editorLocatorW = page
                .locator('.monaco-editor, .cm-editor, .CodeMirror, .ace_editor')
                .nth(fileIdx)
              await editorLocatorW.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {})
              await editorLocatorW.click({ timeout: 2000 }).catch(() => {})
              const method = await setEditorContent(page, code, fileIdx)
              result = `Code written via ${method}`
            } else if (toolUse.name === 'code_editor_replace_lines') {
              const startLine = Number(input.start_line)
              const endLine = Number(input.end_line)
              const newCode = String(input.new_code)
              const fileIdx = Number(input.file_index ?? 0)
              const replaceMethod = await page.evaluate(
                ([start, end, code, idx]: [number, number, string, number]) => {
                  const win = window as any
                  if (win.monaco?.editor) {
                    const models = win.monaco.editor.getModels()
                    const model = models?.[idx] ?? models?.[0]
                    const editors = win.monaco.editor.getEditors?.()
                    const editor = editors?.[idx] ?? editors?.[0]
                    if (model && editor && win.monaco.Range) {
                      editor.executeEdits('agent', [
                        {
                          range: new win.monaco.Range(
                            start,
                            1,
                            end,
                            model.getLineMaxColumn(end)
                          ),
                          text: code
                        }
                      ])
                      return 'monaco'
                    }
                  }
                  const cm6Els = document.querySelectorAll('.cm-editor')
                  const cm6El = (cm6Els[idx] ?? cm6Els[0]) as any
                  if (cm6El?.cmView) {
                    const rawCm = cm6El.cmView
                    const view =
                      rawCm.view && typeof rawCm.view.dispatch === 'function'
                        ? rawCm.view
                        : typeof rawCm.dispatch === 'function'
                          ? rawCm
                          : null
                    if (view) {
                      const doc = view.state.doc
                      const from = doc.line(Math.min(start, doc.lines)).from
                      const to = doc.line(Math.min(end, doc.lines)).to
                      view.dispatch({ changes: { from, to, insert: code } })
                      return 'codemirror6'
                    }
                  }
                  return null
                },
                [startLine, endLine, newCode, fileIdx]
              )
              result = replaceMethod
                ? `Replaced lines ${startLine}–${endLine} via ${replaceMethod}`
                : `Error: could not replace lines — editor not accessible`
            } else if (toolUse.name === 'code_editor_get_language') {
              const editorType = await detectEditorType(page)
              const lang = await page.evaluate((type: string) => {
                const win = window as any
                if (type === 'monaco' && win.monaco?.editor) {
                  const models = win.monaco.editor.getModels()
                  if (models?.length > 0) return models[0].getLanguageId()
                  const editors = win.monaco.editor.getEditors?.()
                  if (editors?.length > 0)
                    return editors[0].getModel()?.getLanguageId() ?? null
                }
                if (type === 'codemirror6') {
                  const cm6El = document.querySelector('.cm-editor')
                  if (cm6El) {
                    const cls = Array.from(cm6El.classList).find((c) =>
                      c.startsWith('cm-lang-')
                    )
                    if (cls) return cls.replace('cm-lang-', '')
                  }
                }
                // Fallback: language selector dropdown
                const select = document.querySelector(
                  'select[id*="lang" i], select[name*="lang" i], select[class*="lang" i]'
                ) as HTMLSelectElement | null
                if (select?.value) return select.value
                return null
              }, editorType)
              result = lang
                ? `Language: ${lang}`
                : 'Could not detect language — check the editor or page source'
            } else if (toolUse.name === 'type_into_editor') {
              await typeIntoEditor(page, String(input.code), {
                delay: input.delay ? Number(input.delay) : 15,
                clearFirst: input.clear_first !== false
              })
              result = `Typed ${String(input.code).length} chars into editor`
            } else if (toolUse.name === 'run_code') {
              const customSel = input.selector ? String(input.selector) : null
              const runSelectors = customSel
                ? [customSel]
                : [
                    'button:has-text("Run")',
                    'button:has-text("Execute")',
                    'button:has-text("Check")',
                    'button:has-text("Submit")',
                    'button:has-text("Test")',
                    'button[aria-label*="Run" i]',
                    'button[aria-label*="Execute" i]',
                    '[data-cy*="run" i]',
                    '[data-testid*="run" i]',
                    '.run-button',
                    '#run-button'
                  ]
              let ran = false
              for (const sel of runSelectors) {
                try {
                  const el = page.locator(sel).first()
                  if (await el.isVisible({ timeout: 400 })) {
                    await el.click()
                    await page.waitForLoadState('domcontentloaded', { timeout: 2000 }).catch(() => {})
                    ran = true
                    const runWaitMs = page.url().includes('codefinity.com') ? 3500 : 2500
                    await page.waitForTimeout(runWaitMs)
                    const outputText = await page.evaluate(() => {
                      const candidates = [
                        '.test-results',
                        '.output-panel',
                        '[data-testid="output"]',
                        '#result-state',
                        '.result-container',
                        '.testcase-results',
                        '#compile-output',
                        '[class*="output"]',
                        '[class*="result"]',
                        '[class*="console"]',
                        'pre'
                      ]
                      for (const s of candidates) {
                        const el = document.querySelector(s)
                        const text = el?.textContent?.trim()
                        if (text) return text.slice(0, 2000)
                      }
                      const editor = document.querySelector(
                        '.cm-editor, .CodeMirror, .monaco-editor'
                      )
                      if (editor) {
                        let sib = editor.closest('div, section, article')
                          ?.nextElementSibling
                        while (sib) {
                          const text = sib.textContent?.trim()
                          if (text && text.length > 10) return text.slice(0, 2000)
                          sib = sib.nextElementSibling
                        }
                      }
                      return null
                    })
                    result = outputText
                      ? `Clicked run button: ${sel}\n\nOutput:\n${outputText}`
                      : `Clicked run button: ${sel}\n\n(no output panel found — check screenshot)`
                    break
                  }
                } catch {}
              }
              if (!ran)
                result = 'No run/execute button found — try using click_element with the button text'
              if (ran) {
                const outputEl = page
                  .locator(
                    '[class*="output"],[class*="result"],[class*="testcase"],[class*="console"],[id*="output"],[id*="result"]'
                  )
                  .first()
                if (await outputEl.isVisible({ timeout: 1000 }).catch(() => false)) {
                  try {
                    const buf = await outputEl.screenshot({ type: 'jpeg', quality: 80 })
                    send('agent:step', {
                      runId,
                      type: 'screenshot',
                      data: buf.toString('base64')
                    })
                  } catch {}
                }
              }
            } else if (toolUse.name === 'capture_test_output') {
              const customSel = input.selector ? String(input.selector) : null
              const outputText = await page.evaluate((sel: string | null) => {
                const candidates = sel
                  ? [sel]
                  : [
                      '.test-results',
                      '.output-panel',
                      '[data-testid="output"]',
                      '#result-state',
                      '.result-container',
                      '.testcase-results',
                      '#compile-output',
                      '[class*="output"]',
                      '[class*="result"]',
                      '[class*="console"]',
                      'pre'
                    ]
                for (const s of candidates) {
                  const el = document.querySelector(s)
                  const text = el?.textContent?.trim()
                  if (text) return text.slice(0, 3000)
                }
                const editor = document.querySelector(
                  '.cm-editor, .CodeMirror, .monaco-editor'
                )
                if (editor) {
                  let sib = editor.closest('div, section, article')?.nextElementSibling
                  while (sib) {
                    const text = sib.textContent?.trim()
                    if (text && text.length > 10) return text.slice(0, 3000)
                    sib = sib.nextElementSibling
                  }
                }
                return null
              }, customSel)
              result =
                outputText ??
                '(no output panel found — try extract_content for full page text)'
            } else if (toolUse.name === 'capture_console') {
              const logs = await page.evaluate(() => {
                const buf = (window as any).__consoleLogs ?? []
                ;(window as any).__consoleLogs = []
                return buf as { level: string; msg: string }[]
              })
              result = logs.length
                ? logs.map((l) => `[${l.level}] ${l.msg}`).join('\n')
                : 'No console output captured'
            } else if (toolUse.name === 'browser_run_js') {
              const code = String(input.code ?? '')
              const jsResult = await page
                .evaluate(`(function(){ ${code} })()`)
                .catch(
                  (e: Error) => `Error: ${e instanceof Error ? e.message : String(e)}`
                )
              result = (
                typeof jsResult === 'string' ? jsResult : JSON.stringify(jsResult)
              ).slice(0, 4000)
            } else if (toolUse.name === 'list_interactive_elements') {
              const filter = String(input.filter ?? 'all').toLowerCase()
              const selMap: Record<string, string> = {
                buttons: 'button, [role="button"], input[type="submit"], input[type="button"], input[type="reset"]',
                links: 'a[href], [role="link"]',
                inputs: 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]), textarea, select, [role="textbox"], [role="combobox"], [role="spinbutton"]',
                all: 'button, a[href], input:not([type="hidden"]), textarea, select, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="tab"], [role="textbox"], [role="combobox"]'
              }
              const sel = selMap[filter] ?? selMap.all
              const elements = await page.evaluate((selector: string) => {
                return Array.from(document.querySelectorAll(selector))
                  .filter((el) => {
                    const r = (el as HTMLElement).getBoundingClientRect()
                    return r.width > 0 && r.height > 0 && r.top < window.innerHeight + 300 && r.bottom > -300
                  })
                  .slice(0, 60)
                  .map((el, i) => {
                    const e = el as HTMLElement
                    const tag = el.tagName.toLowerCase()
                    const role = el.getAttribute('role') ?? ''
                    const text = (e.textContent?.trim() ?? '').replace(/\s+/g, ' ').slice(0, 60)
                    const ariaLabel = el.getAttribute('aria-label') ?? ''
                    const placeholder = el.getAttribute('placeholder') ?? ''
                    const name = el.getAttribute('name') ?? ''
                    const testid = el.getAttribute('data-testid') ?? el.getAttribute('data-test') ?? ''
                    const elType = el.getAttribute('type') ?? ''
                    const href = tag === 'a' ? (el.getAttribute('href') ?? '').slice(0, 80) : ''
                    const id = el.getAttribute('id') ?? ''
                    const label = ariaLabel || placeholder || name
                    const parts = [
                      `[${i}]`,
                      `${tag}${elType ? `[type=${elType}]` : ''}`,
                      role ? `role="${role}"` : '',
                      text ? `text="${text}"` : '',
                      label ? `label="${label}"` : '',
                      testid ? `testid="${testid}"` : '',
                      id ? `id="${id}"` : '',
                      href ? `href="${href}"` : ''
                    ].filter(Boolean)
                    return parts.join(' ')
                  })
              }, sel).catch(() => [] as string[])
              result = Array.isArray(elements) && elements.length > 0
                ? elements.join('\n')
                : `No interactive elements found (filter="${filter}").`
            } else if (toolUse.name === 'list_frames') {
              const frames = await getFrames(page)
              if (frames.length <= 1) {
                result = 'No iframes found on this page (only main frame).'
              } else {
                result = frames
                  .slice(1)
                  .map((f) => {
                    const dims = f.width && f.height ? ` [${f.width}x${f.height}]` : ''
                    const origin = f.sameOrigin ? 'same-origin' : 'cross-origin'
                    const access = f.accessible ? 'accessible' : 'inaccessible'
                    const nameStr = f.name ? `name="${f.name}"` : '(no name)'
                    const srcStr = f.src ? `src="${f.src}"` : '(no src)'
                    return `frame[${f.index}] ${nameStr} ${srcStr} ${origin} ${access}${dims}`
                  })
                  .join('\n')
              }
            } else {
              result = `Error: unknown tool '${toolUse.name}' — no handler registered`
            }
          } catch (toolErr) {
            result = `Error: ${toolErr instanceof Error ? toolErr.message : String(toolErr)}`
          }
          // Update dedup tracking for read-only tools
          lastToolName = toolUse.name
          lastToolInputKey = toolInputKey
          lastToolResult = typeof result === 'string' ? result.slice(0, 500) : JSON.stringify(result).slice(0, 500)
          toolResults.push({ type: 'tool_result', tool_use_id: toolUse.id, content: result })
        }

        // If any tool caused a new tab/window to open, switch to it now
        if (pendingNewPage) {
          const np = pendingNewPage
          pendingNewPage = null
          // Remove stale listeners from old page so they don't fire with wrong URLs
          // (onNavigate captures `page` by reference — after reassignment it would
          // return np.url() for old-page events, sending incorrect URL change events)
          page.off('load', onNavigate)
          page.removeAllListeners('framenavigated')
          await np.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {})
          np.on('dialog', async (dialog) => { await dialog.accept().catch(() => {}) })
          // Bug #2 fix: attach the named onNavigate reference so page.off('load', onNavigate)
          // in switchToPage correctly removes the listener (anonymous lambdas can't be removed).
          np.on('load', onNavigate)
          np.on('framenavigated', (frame) => {
            if (frame === np.mainFrame()) onNavigate()
          })
          page = np
          memory.currentUrl = page.url()
          send('browser:urlChange', { url: page.url() })
          send('agent:step', { runId, type: 'thinking', data: `New tab opened — switched to: ${page.url()}` })
          // Append to the last tool result so the agent knows it's on a new page
          const lastResult = toolResults[toolResults.length - 1]
          if (lastResult) {
            lastResult.content = String(lastResult.content) + ` → new tab opened, agent is now on: ${page.url()}`
          }
        }

        const hadVisualTool = toolUses.some((t) => !skipShot.has(t.name))
        if (hadVisualTool) {
          const shot = await takeScreenshot(page)
          if (shot) {
            stepShot = shot
            send('agent:step', { runId, type: 'screenshot', data: shot })
          }
        }

        prevAttemptHadCodeTool = toolUses.some((t) =>
          [
            'code_editor_write',
            'code_editor_read',
            'run_code',
            'code_editor_replace_lines'
          ].includes(t.name)
        )

        // Loop detection: if the same tool sequence repeats 3 times in a row,
        // break out of the attempt loop early so recovery logic can replan.
        // Exclusions:
        //   - request_human_verification: a wait state, not a stuck action — the agent
        //     is correctly blocking until the user acts (e.g. 2FA phone tap).
        //   - extract_content / browser_run_js only: diagnostic probes used to read
        //     page state; repeating them is not a loop, it means the page is slow or
        //     blank and the agent is waiting for content to appear.
        if (!stepComplete) {
          const toolNames = toolUses.map((t) => t.name)
          const isHumanWait = toolNames.includes('request_human_verification') ||
                              toolNames.includes('ask_user')
          const isDiagnosticOnly = toolNames.length > 0 &&
            toolNames.every((n) => n === 'extract_content' || n === 'browser_run_js')
          if (!isHumanWait && !isDiagnosticOnly) {
            const attemptKey = toolNames.join(',')
            recentAttemptKeys.push(attemptKey)
            if (recentAttemptKeys.length > 5) recentAttemptKeys.shift()
            const last3 = recentAttemptKeys.slice(-3)
            if (
              last3.length === 3 &&
              last3.every((k) => k === last3[0]) &&
              last3[0].length > 0
            ) {
              send('agent:step', {
                runId,
                type: 'thinking',
                data: `Loop detected — same action sequence repeated 3× (${last3[0]}). Forcing recovery.`
              })
              break
            }
          }
        }

        // Ensure every tool_use in the assistant response has a matching tool_result.
        // If the tool execution loop broke early (abort, error, URL loop, etc.),
        // some tool_use IDs may be missing from toolResults. The Anthropic API
        // requires every tool_use to be immediately followed by its tool_result.
        const resultIds = new Set(toolResults.map((r: any) => r.tool_use_id))
        for (const block of response.content) {
          if (block.type === 'tool_use' && !resultIds.has(block.id)) {
            toolResults.push({
              type: 'tool_result',
              tool_use_id: block.id,
              content: 'Tool execution skipped (task aborted or loop broken)',
              is_error: true,
            })
          }
        }

        messages.push({ role: 'assistant', content: response.content })
        let turnUserContent: any = toolResults
        if (prevAttemptHadCodeTool) {
          const errorContent = toolResults
            .map((r) =>
              typeof r.content === 'string' ? r.content : JSON.stringify(r.content)
            )
            .join('\n')
          if (
            /error|failed|exception|segfault|SIGSEGV|undefined reference|wrong answer/i.test(
              errorContent
            )
          ) {
            const snippet = errorContent.slice(0, 300)
            turnUserContent = [
              ...toolResults,
              {
                type: 'text',
                text: `ERROR ANALYSIS REQUIRED: Before writing any new code:\n1. Identify the EXACT error type and line number from: "${snippet}"\n2. Determine the minimal change needed (use code_editor_replace_lines)\n3. State your fix hypothesis, then apply it\nDo NOT rewrite the whole file.`
              }
            ]
          }
        }
        messages.push({ role: 'user', content: turnUserContent })

        // Now safe to inject deferred user messages — the tool_use/tool_result
        // pair above is complete, so adding user messages here won't break the
        // Anthropic API contract.
        if (deferredUserMessages.length > 0) {
          for (const msg of deferredUserMessages) {
            messages.push({
              role: 'user',
              content: `[User command mid-task]: ${msg}\n\nThis is a direct instruction from the user. You MUST:\n- If this changes the task goal, update your plan and redirect immediately.\n- If this is a correction, apply it before your next action.\n- If this is informational, acknowledge and continue.\nRespond briefly to confirm you understood, then proceed.`
            })
          }
          deferredUserMessages = []
        }

        // Sanitize after all pushes — ensures messages is always in a valid state
        // for the next iteration (catches any edge case from deferred user messages).
        sanitizeMessages(messages)

        // Keep conversation history bounded: compress old turns until under the limit.
        // Running in a loop ensures we reach the target even after many fast retries.
        const MAX_HISTORY_MESSAGES = 20
        while (messages.length > MAX_HISTORY_MESSAGES) summarizeAndPrune(messages)
      }

      maxAttemptsUsed = Math.max(maxAttemptsUsed, stepMaxAttempts)
      lastStepToolSequence = [...stepToolSequence]

      if (!stepComplete && !controller.signal.aborted) {
        if (!recoveredSteps.has(stepIdx)) {
          recoveredSteps.add(stepIdx)
          send('agent:step', {
            runId,
            type: 'recovery',
            data: 'Step failed — analyzing and attempting recovery…'
          })
          const remaining = plan.steps
            .slice(stepIdx + 1)
            .map((s) => ({ description: s.description, doneCriteria: s.doneCriteria }))
          const recovery = await recoverFailedStep(
            client,
            page,
            task,
            plan.steps[stepIdx],
            remaining as PlanStep[],
            controller.signal
          )
          if (recovery.action === 'replan' && recovery.steps && recovery.steps.length > 0) {
            const newSteps: PlanStep[] = recovery.steps.map((s, i) => ({
              index: stepIdx + i + 1,
              description: s.description,
              doneCriteria: s.doneCriteria,
              status: 'pending'
            }))
            plan.steps = [...plan.steps.slice(0, stepIdx), ...newSteps]
            plan.totalSteps = plan.steps.length
            send('agent:planUpdate', { runId, plan: { ...plan } })
            send('agent:step', {
              runId,
              type: 'recovery',
              data: `Replanned with ${newSteps.length} new steps`
            })
            stepIdx--
          } else {
            if (recovery.instruction) {
              plan.steps[stepIdx].description = recovery.instruction
              send('agent:planUpdate', { runId, plan: { ...plan } })
            }
            send('agent:step', {
              runId,
              type: 'recovery',
              data: recovery.instruction ?? 'Retrying with alternative approach…'
            })
            stepIdx--
          }
        } else {
          plan.steps[stepIdx].status = 'failed'
          send('agent:planUpdate', { runId, plan: { ...plan } })
          const failCtx = `Task: ${task}\nFailed step: "${plan.steps[stepIdx].description}"\nDone criteria: "${plan.steps[stepIdx].doneCriteria}"\nTool sequence tried: [${stepToolSequence.join(' → ')}]\nThis step failed even after recovery. What lesson should future runs remember?`
          const failHost = getHostname(memory.currentUrl) || ''
          distillLesson(client, failCtx, controller.signal)
            .then((lesson) => {
              if (lesson) persistLessonDB(agentId, lesson, failHost, 'step_fail')
            })
            .catch(err => console.warn('[distillLesson] step_fail:', err))
        }
      }
    }

    if (!controller.signal.aborted) {
      const finalShot = await takeScreenshot(page)
      send('agent:step', {
        runId,
        type: 'complete',
        data: finalResult || 'All plan steps executed'
      })
      if (finalShot) send('agent:step', { runId, type: 'screenshot', data: finalShot })
      const summary = await generateTaskSummary(
        client,
        task,
        plan,
        finalResult,
        controller.signal
      )
      send('agent:step', { runId, type: 'outcome', data: summary })
      saveSettings({
        lastTaskContext: {
          task,
          url: memory.currentUrl || memory.targetUrl || '',
          summary,
          completedAt: new Date().toISOString()
        }
      })
      try {
        const successLesson = await distillLesson(
          client,
          `This task SUCCEEDED. Distill a single reusable lesson about what worked — the navigation pattern, interaction approach, selector, or strategy — for future runs on this site.\nLast tool sequence: [${lastStepToolSequence.join(' → ')}]\n\nMessages: ${JSON.stringify(messages.slice(-4))}`,
          controller.signal
        )
        if (successLesson)
          persistLessonDB(agentId, successLesson, getHostname(memory.currentUrl) || '', 'success')
      } catch {}
      const totalTokens = totalInputTokens + totalOutputTokens
      const isSlowTokens = avgTokensFromHistory > 0 && totalTokens > avgTokensFromHistory * 2
      const isSlowAttempts = maxAttemptsUsed >= 5
      if (isSlowTokens || isSlowAttempts) {
        const reason = isSlowTokens
          ? `used ${totalTokens} tokens vs avg ${Math.round(avgTokensFromHistory)}`
          : `a step required ${maxAttemptsUsed} attempts`
        const slowCtx = `Task: ${task}\nThis run was slow — ${reason}. What strategy would make this faster next time?`
        const slowAbortCtrl = new AbortController()
        const slowAbortTimer = setTimeout(() => slowAbortCtrl.abort(), 30_000)
        distillLesson(client, slowCtx, slowAbortCtrl.signal)
          .then((lesson) => {
            if (lesson) persistLessonDB(agentId, lesson, getHostname(memory.currentUrl) || '', 'slow')
          })
          .catch(err => console.warn('[distillLesson] slow:', err))
          .finally(() => clearTimeout(slowAbortTimer))
      }
      const latency = Date.now() - startTime
      dbRun(
        'UPDATE agent_runs SET output=?,status=?,tokens_input=?,tokens_output=?,tokens_cache_write=?,tokens_cache_read=?,cost_usd=?,latency_ms=? WHERE id=?',
        [summary, 'completed', totalInputTokens, totalOutputTokens, totalCacheWriteTokens, totalCacheReadTokens, totalCostUSD, latency, runId]
      )
      send('agent:taskComplete', {
        runId,
        tokensIn:   totalInputTokens,
        tokensOut:  totalOutputTokens,
        cacheWrite: totalCacheWriteTokens,
        cacheRead:  totalCacheReadTokens,
        costUSD:    totalCostUSD,
        latency
      })
      ipcMain.emit('_internal:agentComplete', null, { runId })
      if (getSettings().enableWorkflowLearning) {
        learnFromBrowserRun(event, { agentId, task, summary, latencyMs: latency, memory })
      }
    }
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError'
    const errorMsg = isAbort
      ? 'Task cancelled.'
      : err instanceof Error
        ? err.message
        : 'Unknown error'
    const latency = Date.now() - startTime
    dbRun(
      'UPDATE agent_runs SET output=?,status=?,tokens_input=?,tokens_output=?,tokens_cache_write=?,tokens_cache_read=?,cost_usd=?,latency_ms=?,error=? WHERE id=?',
      [finalResult, isAbort ? 'cancelled' : 'error', totalInputTokens, totalOutputTokens, totalCacheWriteTokens, totalCacheReadTokens, totalCostUSD, latency, errorMsg, runId]
    )
    if (isAbort) {
      send('agent:taskComplete', {
        runId,
        tokensIn:   totalInputTokens,
        tokensOut:  totalOutputTokens,
        cacheWrite: totalCacheWriteTokens,
        cacheRead:  totalCacheReadTokens,
        costUSD:    totalCostUSD,
        latency
      })
      ipcMain.emit('_internal:agentComplete', null, { runId })
    } else {
      send('agent:taskError', { runId, error: errorMsg })
      ipcMain.emit('_internal:agentComplete', null, { runId })
      const errHost = getHostname(memory.currentUrl) || ''
      const errCtx = `Task: ${task}\nError: ${errorMsg}\nLast tool sequence: [${lastStepToolSequence.join(' → ')}]\nWhat lesson should future runs remember to avoid this error?`
      const errAbortCtrl = new AbortController()
      const errAbortTimer = setTimeout(() => errAbortCtrl.abort(), 30_000)
      distillLesson(client, errCtx, errAbortCtrl.signal)
        .then((lesson) => {
          if (lesson) persistLessonDB(agentId, lesson, errHost, 'failure')
        })
        .catch(err => console.warn('[distillLesson] failure:', err))
        .finally(() => clearTimeout(errAbortTimer))
      const totalTokens = totalInputTokens + totalOutputTokens
      const isSlowTokens = avgTokensFromHistory > 0 && totalTokens > avgTokensFromHistory * 2
      const isSlowAttempts = maxAttemptsUsed >= 5
      if (isSlowTokens || isSlowAttempts) {
        const reason = isSlowTokens
          ? `used ${totalTokens} tokens vs avg ${Math.round(avgTokensFromHistory)}`
          : `a step required ${maxAttemptsUsed} attempts`
        const slowCtx = `Task: ${task}\nThis run was slow — ${reason}. What strategy would make this faster next time?`
        const errSlowAbortCtrl = new AbortController()
        const errSlowAbortTimer = setTimeout(() => errSlowAbortCtrl.abort(), 30_000)
        distillLesson(client, slowCtx, errSlowAbortCtrl.signal)
          .then((lesson) => {
            if (lesson) persistLessonDB(agentId, lesson, errHost, 'slow')
          })
          .catch(err => console.warn('[distillLesson] err_slow:', err))
          .finally(() => clearTimeout(errSlowAbortTimer))
      }
      const failureAbortCtrl = new AbortController()
      const lastStepsText = messages
        .slice(-6)
        .map((m) => JSON.stringify(m.content))
        .join('\n')
      client.messages
        .create(
          {
            model: 'claude-haiku-4-5-20251001',
            max_tokens: 200,
            messages: [
              {
                role: 'user',
                content: `In 2–3 sentences, explain what went wrong in this browser automation run and why.\nTask: ${task}\nError: ${errorMsg}\nLast agent actions:\n${lastStepsText}`
              }
            ]
          },
          { signal: failureAbortCtrl.signal }
        )
        .then((analysis) => {
          try {
            const summary =
              analysis.content[0]?.type === 'text' ? (analysis.content[0] as any).text : ''
            if (summary)
              dbRun('UPDATE agent_runs SET failure_summary=? WHERE id=?', [summary, runId])
          } catch (e) {
            console.warn('[failureAnalysis] DB update failed:', e)
          }
        })
        .catch((e) => console.warn('[failureAnalysis] API call failed:', e))
    }
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle)
    if (_healthMonitorHandle) { clearInterval(_healthMonitorHandle); _healthMonitorHandle = null }
    if (activeController$1 === controller) activeController$1 = null
    if (!isCDPMode) {
      if (activeContext) await activeContext.close().catch(() => {})
      if (activeBrowser) await activeBrowser.close().catch(() => {})
    }
    activeContext = null
    activeBrowser = null
    isCDPMode = false
    if (activeRunId === runId) activeRunId = null
  }
}

// ── Clarify task ──────────────────────────────────────────────────────────

export async function clarifyBrowserTask(
  task: string,
  systemPrompt: string
): Promise<{ needsClarification: boolean; questions?: string[] }> {
  const settings = getSettings()
  if (!settings.anthropicApiKey) return { needsClarification: false }
  const client = new Anthropic({ apiKey: settings.anthropicApiKey, timeout: 90000 })
  const clarifySystem = `You are a task pre-flight analyzer. Read the user's browser automation task.
If the task is clear and specific enough to execute without guessing, respond with exactly: {"needsClarification":false}
If the task is ambiguous, missing a critical detail, or could reasonably be interpreted in multiple different ways that would lead to very different actions, respond with: {"needsClarification":true,"questions":["concise question 1","concise question 2"]}
Rules: max 3 questions, only ask what genuinely matters for execution, do not ask for things you can figure out yourself. Do not wrap in markdown.`
  try {
    const response = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 256,
      system: clarifySystem,
      messages: [
        {
          role: 'user',
          content: `Task: ${task}\n\nAdditional context: ${systemPrompt}`
        }
      ]
    })
    const text = (response.content.find((b) => b.type === 'text') as any)?.text ?? ''
    return JSON.parse(text)
  } catch {
    return { needsClarification: false }
  }
}
