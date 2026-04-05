import Anthropic from '@anthropic-ai/sdk'
import type { IpcMainInvokeEvent } from 'electron'
import { eq } from 'drizzle-orm'
import { getDatabase } from './database.service'
import { getDrizzleDb } from '../db/client'
import { agentRuns } from '../db/schema'
import { getSettings } from './settings.service'
import { runDesktopSubtask, runBrowserSubtask, takeScreenshot, getSharedMemory, setSharedMemory, clearSharedMemory } from './collaboration.service'
import { learnFromTextRun } from './workflow-learning.service'

let activeController: AbortController | null = null
let chatController: AbortController | null = null

export function cancelCurrentRun(): void {
  activeController?.abort()
  activeController = null
}

export function cancelChatStream(): void {
  chatController?.abort()
  chatController = null
}

export async function runAgentStream(
  event: IpcMainInvokeEvent,
  agentId: string,
  agentName: string,
  systemPrompt: string,
  capabilities: string[],
  input: string,
  runId: string
): Promise<void> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) {
    event.sender.send('agent:runError', { runId, error: 'API key not set. Click "API Key" to configure.' })
    return
  }

  clearSharedMemory()
  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 90000 })
  const controller = new AbortController()
  activeController = controller

  const send = (channel: string, ...args: unknown[]) => {
    if (!event.sender.isDestroyed()) event.sender.send(channel, ...args)
  }

  const capList = capabilities.length > 0 ? `\n\nEnabled capabilities: ${capabilities.join(', ')}.` : ''
  const collaborationNote = `

AUTOMATION TOOLS (use when the task requires interacting with macOS apps, browsers, or the desktop):
- run_desktop_action(task): Automate anything on the desktop — open apps, fill forms, click UI, control macOS
- run_browser_action(task, url?): Automate a task in a real web browser — navigate, click, fill forms, extract data
- take_desktop_screenshot(): See what's currently on screen
- write_shared_memory(key, value) / read_shared_memory(): Share data between agents
Only use these tools when the user's task genuinely requires desktop or browser interaction.`
  const fullSystem = (systemPrompt || `You are ${agentName}, a helpful AI agent.`) + capList + collaborationNote

  const collaborationTools: Anthropic.Tool[] = [
    {
      name: 'run_desktop_action',
      description: 'Execute a task on the macOS desktop — interact with apps, fill forms, navigate browsers, take screenshots, automate any desktop workflow. Returns a result summary when done.',
      input_schema: {
        type: 'object' as const,
        properties: { task: { type: 'string', description: 'What to do on the desktop, described in plain language' } },
        required: ['task'],
      },
    },
    {
      name: 'take_desktop_screenshot',
      description: 'Capture the current macOS desktop as an image so you can see what is on screen.',
      input_schema: { type: 'object' as const, properties: {} },
    },
    {
      name: 'read_shared_memory',
      description: 'Read key-value notes written by the desktop automation agent.',
      input_schema: { type: 'object' as const, properties: {} },
    },
    {
      name: 'write_shared_memory',
      description: 'Write a note for the desktop agent to read.',
      input_schema: {
        type: 'object' as const,
        properties: {
          key: { type: 'string' },
          value: { type: 'string' },
        },
        required: ['key', 'value'],
      },
    },
    {
      name: 'run_browser_action',
      description: 'Automate a task in a real web browser using Playwright — navigate pages, fill forms, click buttons, extract data. Returns a result summary when done.',
      input_schema: {
        type: 'object' as const,
        properties: {
          task: { type: 'string', description: 'What to do in the browser, described in plain language' },
          url: { type: 'string', description: 'Optional starting URL to navigate to first' },
        },
        required: ['task'],
      },
    },
  ]

  const startTime = Date.now()
  const db = await getDatabase()
  const orm = getDrizzleDb(db)

  orm.insert(agentRuns).values({
    id: runId, agent_id: agentId, input, output: '', status: 'running',
    tokens_input: 0, tokens_output: 0, latency_ms: 0, error: '',
    created_at: new Date().toISOString(),
  }).run()

  let fullOutput = ''
  let totalInputTokens = 0
  let totalOutputTokens = 0

  try {
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: input }]

    while (true) {
      const stream = client.messages.stream(
        {
          model: 'claude-sonnet-4-6',
          max_tokens: 4096,
          system: fullSystem,
          tools: collaborationTools,
          messages,
        },
        { signal: controller.signal }
      )

      const pendingToolUse = new Map<number, { id: string; name: string; inputStr: string }>()

      for await (const chunk of stream) {
        if (chunk.type === 'content_block_start' && chunk.content_block.type === 'tool_use') {
          pendingToolUse.set(chunk.index, { id: chunk.content_block.id, name: chunk.content_block.name, inputStr: '' })
        }
        if (chunk.type === 'content_block_delta' && chunk.delta.type === 'input_json_delta') {
          const tu = pendingToolUse.get(chunk.index)
          if (tu) tu.inputStr += chunk.delta.partial_json
        }
        if (chunk.type === 'content_block_delta' && chunk.delta.type === 'text_delta') {
          fullOutput += chunk.delta.text
          send('agent:runChunk', { runId, text: chunk.delta.text })
        }
      }

      const finalMsg = await stream.finalMessage()
      totalInputTokens += finalMsg.usage?.input_tokens ?? 0
      totalOutputTokens += finalMsg.usage?.output_tokens ?? 0

      // Use stop_details (SDK v0.82+) when available
      const agentStopDetails = (finalMsg as any).stop_details
      if (agentStopDetails?.type === 'max_tokens') {
        console.warn('[agent] Response truncated by max_tokens — breaking loop')
      }
      if (finalMsg.stop_reason !== 'tool_use' || pendingToolUse.size === 0) break

      messages.push({ role: 'assistant', content: finalMsg.content })
      const toolResults: Anthropic.ToolResultBlockParam[] = []

      for (const [, tu] of pendingToolUse) {
        const toolInput = JSON.parse(tu.inputStr || '{}')
        send('agent:step', { runId, type: tu.name, data: toolInput })

        let toolResult: string | Anthropic.ToolResultBlockParam['content'] = 'ok'

        try {
          if (tu.name === 'run_desktop_action') {
            toolResult = await runDesktopSubtask(event, runId, toolInput.task as string, controller.signal)
          } else if (tu.name === 'take_desktop_screenshot') {
            const shot = await takeScreenshot()
            send('agent:step', { runId, type: 'screenshot', data: shot })
            toolResult = [{ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png' as const, data: shot } }]
          } else if (tu.name === 'read_shared_memory') {
            toolResult = JSON.stringify(getSharedMemory())
          } else if (tu.name === 'write_shared_memory') {
            setSharedMemory(toolInput.key as string, toolInput.value as string)
            toolResult = 'Memory written'
          } else if (tu.name === 'run_browser_action') {
            toolResult = await runBrowserSubtask(event, runId, toolInput.task as string, controller.signal, toolInput.url as string | undefined)
          }
        } catch (e) {
          toolResult = `Error: ${e instanceof Error ? e.message : String(e)}`
        }

        toolResults.push({ type: 'tool_result', tool_use_id: tu.id, content: toolResult })
      }

      messages.push({ role: 'user', content: toolResults })
    }

    const latency = Date.now() - startTime
    orm.update(agentRuns).set({
      output: fullOutput, status: 'completed',
      tokens_input: totalInputTokens, tokens_output: totalOutputTokens, latency_ms: latency,
    }).where(eq(agentRuns.id, runId)).run()
    send('agent:runComplete', { runId, tokensIn: totalInputTokens, tokensOut: totalOutputTokens, latency })
    learnFromTextRun(event, { agentId, task: input, summary: fullOutput, latencyMs: latency })
  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === 'AbortError'
    const errorMsg = isAbort ? 'Run cancelled.' : (err instanceof Error ? err.message : 'Unknown error')
    const latency = Date.now() - startTime
    orm.update(agentRuns).set({
      output: fullOutput, status: isAbort ? 'cancelled' : 'error', latency_ms: latency, error: errorMsg,
    }).where(eq(agentRuns.id, runId)).run()
    if (isAbort) {
      send('agent:runComplete', { runId, tokensIn: 0, tokensOut: 0, latency })
    } else {
      send('agent:runError', { runId, error: errorMsg })
    }
  } finally {
    if (activeController === controller) activeController = null
  }
}

export async function runChatStream(
  event: IpcMainInvokeEvent,
  systemPrompt: string,
  messages: Array<{ role: string; content: string }>,
  runId: string
): Promise<void> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) {
    event.sender.send('chat:error', 'API key not set. Click "API Key" to configure.', runId)
    return
  }

  const client = new Anthropic({ apiKey: anthropicApiKey, timeout: 90000 })
  const chatCtrl = new AbortController()
  chatController = chatCtrl

  const sendChat = (channel: string, ...args: unknown[]) => {
    if (!event.sender.isDestroyed()) event.sender.send(channel, ...args)
  }

  try {
    // Sliding window: keep only the most recent turns to prevent unbounded
    // token growth in long conversations. Full history stays in the UI.
    const MAX_CHAT_HISTORY = 20
    const trimmedMessages = messages.length > MAX_CHAT_HISTORY
      ? messages.slice(-MAX_CHAT_HISTORY)
      : messages

    const stream = client.messages.stream(
      {
        model: 'claude-sonnet-4-6',
        max_tokens: 4096,
        system: systemPrompt,
        messages: trimmedMessages as Anthropic.MessageParam[],
      },
      { signal: chatCtrl.signal }
    )

    for await (const chunk of stream) {
      if (chunk.type === 'content_block_delta' && chunk.delta.type === 'text_delta') {
        sendChat('chat:chunk', chunk.delta.text, runId)
      }
    }

    const final = await stream.finalMessage()
    sendChat('chat:complete', { in: final.usage?.input_tokens ?? 0, out: final.usage?.output_tokens ?? 0 }, runId)
  } catch (err: unknown) {
    const isAbort = err instanceof Error && err.name === 'AbortError'
    if (isAbort) {
      sendChat('chat:complete', { in: 0, out: 0 }, runId)
    } else {
      const errorMsg = err instanceof Error ? err.message : 'Unknown error'
      sendChat('chat:error', errorMsg, runId)
    }
  } finally {
    if (chatController === chatCtrl) chatController = null
  }
}
