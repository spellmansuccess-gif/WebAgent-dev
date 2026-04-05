/**
 * debugAgent.service.ts
 *
 * The Debugging Agent — a specialized AI that lives in the Debug section.
 * It can analyze failed runs, explain patterns, update Agent.md, manage debug
 * rules, and communicate via shared memory with other agents.
 *
 * Multi-agent ready: registers itself in shared memory on every chat turn.
 */

import Anthropic from '@anthropic-ai/sdk'
import { IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'crypto'
import { getSettings } from './settings.service'
import { readAgentMd, appendLearnedRule } from './agentMd.service'
import { getAllRules, createManualRule, updateRuleStatus } from './debug.service'
import { dbAll, dbRun } from './database.service'
import { getSharedMemory, setSharedMemory } from './collaboration.service'

// ── Agent identity (multi-agent ready) ────────────────────────────────────────

export const DEBUG_AGENT_ID = 'debug-agent'
export const DEBUG_AGENT_NAME = 'Debug Agent'

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface DebugAgentSession {
  id: string
  run_id: string | null
  role: 'user' | 'assistant'
  content: string
  tool_calls: string[]
  created_at: string
}

// ── System prompt ─────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are WebAgent's Debugging Agent — a specialized AI embedded in the app's Debug section.

Your identity: agent_id="${DEBUG_AGENT_ID}", name="${DEBUG_AGENT_NAME}"

Your job:
- Analyze browser automation runs that failed or behaved unexpectedly
- Identify root causes (not just symptoms) — WHY did it fail, not just what happened
- Propose and apply specific fixes: update Agent.md, create/approve debug rules, or adjust the system prompt
- Answer questions about agent behavior, patterns, and improvements

When analyzing a run:
1. Read the run details and tool sequence if not already in context
2. Identify the actual root cause — was it wrong selector, missing wait_for, iframe not checked, wrong tool order?
3. Explain clearly in 2-3 sentences
4. Propose a concrete fix and offer to apply it immediately
5. If the fix is a persistent rule, write it to Agent.md or create a debug rule

Be direct and actionable. Skip generic advice — give specific fixes that address the exact failure.

You are part of a multi-agent system. Use read_shared_memory and write_shared_memory to coordinate with other agents when relevant.`

// ── Tools ─────────────────────────────────────────────────────────────────────

const TOOLS: Anthropic.Tool[] = [
  {
    name: 'get_run_details',
    description: 'Get full details of a specific agent run: input task, output, error, status, token usage',
    input_schema: {
      type: 'object',
      properties: { run_id: { type: 'string' } },
      required: ['run_id']
    }
  },
  {
    name: 'get_run_analysis',
    description: 'Get the debug analysis for a run: tool sequence, heuristic flags, post-mortem summary',
    input_schema: {
      type: 'object',
      properties: { run_id: { type: 'string' } },
      required: ['run_id']
    }
  },
  {
    name: 'read_agent_md',
    description: "Read the browser agent's current Agent.md — persistent behavioral guidelines loaded at every task start",
    input_schema: { type: 'object', properties: {} }
  },
  {
    name: 'update_agent_md',
    description: 'Append a new persistent rule to Agent.md. Use for lessons that should apply to all future tasks.',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short rule title' },
        rule: { type: 'string', description: 'The rule content' },
        platform: { type: 'string', description: 'Optional: hostname if platform-specific (e.g. codefinity.com)' }
      },
      required: ['title', 'rule']
    }
  },
  {
    name: 'get_debug_rules',
    description: 'List debug rules filtered by status',
    input_schema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['pending', 'applied', 'rejected', 'all'], description: 'Default: all' }
      }
    }
  },
  {
    name: 'create_debug_rule',
    description: 'Create a new debug rule (starts as pending — user must approve to activate)',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        content: { type: 'string', description: 'The behavioral instruction' },
        scope: { type: 'string', enum: ['universal', 'platform'] },
        platform_hostname: { type: 'string', description: 'Required if scope is platform' }
      },
      required: ['title', 'content', 'scope']
    }
  },
  {
    name: 'approve_debug_rule',
    description: 'Approve a pending debug rule, making it immediately active for future runs',
    input_schema: {
      type: 'object',
      properties: { rule_id: { type: 'string' } },
      required: ['rule_id']
    }
  },
  {
    name: 'read_system_prompt',
    description: "Read the browser agent's current default system prompt",
    input_schema: { type: 'object', properties: {} }
  },
  {
    name: 'read_shared_memory',
    description: 'Read all entries from shared memory — used to see what other agents have written',
    input_schema: { type: 'object', properties: {} }
  },
  {
    name: 'write_shared_memory',
    description: 'Write a key-value entry to shared memory — used to communicate with other agents',
    input_schema: {
      type: 'object',
      properties: {
        key: { type: 'string' },
        value: { type: 'string' }
      },
      required: ['key', 'value']
    }
  }
]

// ── Tool execution ─────────────────────────────────────────────────────────────

async function executeTool(name: string, input: Record<string, unknown>): Promise<string> {
  switch (name) {
    case 'get_run_details': {
      const rows = dbAll('SELECT input, output, status, error, failure_summary, tokens_input, tokens_output, latency_ms FROM agent_runs WHERE id = ?', [String(input.run_id)])
      if (!rows.length) return 'Run not found'
      const row = rows[0]
      return JSON.stringify(row, null, 2)
    }

    case 'get_run_analysis': {
      const rows = dbAll('SELECT * FROM debug_analyses WHERE run_id = ?', [String(input.run_id)])
      if (!rows.length) return 'No analysis found for this run'
      const row = rows[0]
      return JSON.stringify({
        ...row,
        tool_sequence: JSON.parse(String(row.tool_sequence || '[]')),
        heuristic_flags: JSON.parse(String(row.heuristic_flags || '[]')),
      }, null, 2)
    }

    case 'read_agent_md':
      return readAgentMd()

    case 'update_agent_md':
      appendLearnedRule(
        String(input.title),
        String(input.rule),
        input.platform ? String(input.platform) : undefined
      )
      return `Agent.md updated — rule "${input.title}" appended`

    case 'get_debug_rules': {
      const status = String(input.status ?? 'all')
      const rules = getAllRules()
      const filtered = status === 'all' ? rules : rules.filter((r: any) => r.status === status)
      return JSON.stringify(filtered, null, 2)
    }

    case 'create_debug_rule': {
      const id = await createManualRule(
        String(input.title),
        String(input.content),
        String(input.scope ?? 'universal'),
        String(input.platform_hostname ?? '')
      )
      return `Debug rule created (ID: ${id}) — status: pending. User must approve in the Rules Manager tab to activate.`
    }

    case 'approve_debug_rule':
      updateRuleStatus(String(input.rule_id), 'applied')
      return `Rule ${input.rule_id} approved and now active`

    case 'read_system_prompt': {
      const settings = getSettings()
      return settings.defaultSystemPrompt ?? '(No custom system prompt — using built-in default)'
    }

    case 'read_shared_memory':
      return JSON.stringify(getSharedMemory(), null, 2)

    case 'write_shared_memory':
      setSharedMemory(String(input.key), String(input.value))
      return `Written: ${input.key} = ${String(input.value).slice(0, 100)}`

    default:
      return `Unknown tool: ${name}`
  }
}

// ── Build run context string for system prompt ────────────────────────────────

function buildRunContext(runId: string): string {
  const runs = dbAll(
    'SELECT input, output, status, error, failure_summary, tokens_input, tokens_output, latency_ms FROM agent_runs WHERE id = ?',
    [runId]
  )
  const analyses = dbAll('SELECT tool_sequence, heuristic_flags, summary FROM debug_analyses WHERE run_id = ?', [runId])

  const run = runs[0]
  const analysis = analyses[0]
  if (!run && !analysis) return ''

  let ctx = `\n\n--- CURRENT RUN CONTEXT (run_id: ${runId}) ---\n`
  if (run) {
    ctx += `Status: ${run.status}\nTask: ${run.input}\n`
    if (run.error) ctx += `Error: ${run.error}\n`
    if (run.failure_summary) ctx += `Failure summary: ${run.failure_summary}\n`
    if (run.output) ctx += `Output: ${String(run.output).slice(0, 400)}\n`
  }
  if (analysis) {
    const seq: string[] = JSON.parse(String(analysis.tool_sequence || '[]'))
    const flags: string[] = JSON.parse(String(analysis.heuristic_flags || '[]'))
    if (seq.length) ctx += `Tool sequence: ${seq.join(' → ')}\n`
    if (flags.length) ctx += `Heuristic flags: ${flags.join(', ')}\n`
    if (analysis.summary) ctx += `Post-mortem: ${analysis.summary}\n`
  }
  ctx += '---'
  return ctx
}

// ── Persist session messages ───────────────────────────────────────────────────

function saveMessage(runId: string | null, role: 'user' | 'assistant', content: string, toolCalls: string[] = []) {
  dbRun(
    'INSERT INTO debug_agent_sessions (id, run_id, role, content, tool_calls, created_at) VALUES (?,?,?,?,?,?)',
    [randomUUID(), runId, role, content, JSON.stringify(toolCalls), new Date().toISOString()]
  )
}

export function getSessionMessages(runId: string | null): DebugAgentSession[] {
  if (runId) {
    return dbAll(
      'SELECT * FROM debug_agent_sessions WHERE run_id = ? ORDER BY created_at ASC',
      [runId]
    ).map(r => ({ ...r, tool_calls: JSON.parse(String(r.tool_calls || '[]')) })) as DebugAgentSession[]
  }
  // General chat: messages with no run_id, last 50
  return dbAll(
    'SELECT * FROM debug_agent_sessions WHERE run_id IS NULL ORDER BY created_at ASC LIMIT 50',
    []
  ).map(r => ({ ...r, tool_calls: JSON.parse(String(r.tool_calls || '[]')) })) as DebugAgentSession[]
}

export function clearSessionMessages(runId: string | null) {
  if (runId) {
    dbRun('DELETE FROM debug_agent_sessions WHERE run_id = ?', [runId])
  } else {
    dbRun('DELETE FROM debug_agent_sessions WHERE run_id IS NULL', [])
  }
}

// ── Main chat function (streaming) ────────────────────────────────────────────

export async function runDebugAgentChat(
  event: IpcMainInvokeEvent,
  messages: ChatMessage[],
  runId: string | null
): Promise<void> {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) {
    event.sender.send('debugAgent:error', 'No API key configured')
    return
  }

  const client = new Anthropic({ apiKey: anthropicApiKey })

  // Register in shared memory (multi-agent readiness)
  setSharedMemory(`agent.${DEBUG_AGENT_ID}.status`, 'active')

  const systemWithContext = runId
    ? SYSTEM_PROMPT + buildRunContext(runId)
    : SYSTEM_PROMPT

  // Persist the user message
  const lastUser = messages[messages.length - 1]
  if (lastUser?.role === 'user') {
    saveMessage(runId, 'user', lastUser.content)
  }

  // Agentic loop — up to 8 tool-use turns
  const loopMessages: Anthropic.MessageParam[] = messages.map(m => ({
    role: m.role,
    content: m.content
  }))

  let finalContent = ''
  const allToolCalls: string[] = []

  try {
    for (let turn = 0; turn < 8; turn++) {
      let turnText = ''

      const stream = await client.messages.stream({
        model: 'claude-sonnet-4-6',
        max_tokens: 2048,
        system: systemWithContext,
        messages: loopMessages,
        tools: TOOLS,
      })

      stream.on('text', (text) => {
        turnText += text
        event.sender.send('debugAgent:chunk', { type: 'text', text })
      })

      const response = await stream.finalMessage()

      // Collect tool calls in this turn
      const toolUses = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')

      for (const tu of toolUses) {
        allToolCalls.push(tu.name)
        event.sender.send('debugAgent:chunk', { type: 'tool_call', name: tu.name })
      }

      if (turnText) finalContent += turnText

      if (response.stop_reason !== 'tool_use') break

      // Execute tool calls and continue loop
      const toolResults: Anthropic.ToolResultBlockParam[] = []
      for (const tu of toolUses) {
        const result = await executeTool(tu.name, tu.input as Record<string, unknown>)
        toolResults.push({ type: 'tool_result', tool_use_id: tu.id, content: result })
      }

      loopMessages.push({ role: 'assistant', content: response.content })
      loopMessages.push({ role: 'user', content: toolResults })
    }

    // Persist the assistant response
    if (finalContent) {
      saveMessage(runId, 'assistant', finalContent, allToolCalls)
    }

    setSharedMemory(`agent.${DEBUG_AGENT_ID}.status`, 'idle')
    event.sender.send('debugAgent:done', { content: finalContent, toolCalls: allToolCalls })
  } catch (err: any) {
    setSharedMemory(`agent.${DEBUG_AGENT_ID}.status`, 'idle')
    event.sender.send('debugAgent:error', err.message ?? 'Unknown error')
  }
}

// ── Auto-analysis after failed runs ───────────────────────────────────────────
// Called from browser.service.ts after a run completes with error status.
// Runs silently in the background and persists the result to the DB.

export function scheduleDebugAgentAutoAnalysis(
  runId: string,
  task: string,
  toolSequence: string[],
  errorMsg: string
): void {
  const { anthropicApiKey } = getSettings()
  if (!anthropicApiKey) return

  // Fire and forget
  ;(async () => {
    try {
      const client = new Anthropic({ apiKey: anthropicApiKey })

      const analysisRows = dbAll('SELECT tool_sequence, heuristic_flags, summary FROM debug_analyses WHERE run_id = ?', [runId])
      const analysis = analysisRows[0]

      const flags: string[] = analysis ? JSON.parse(String(analysis.heuristic_flags || '[]')) : []
      const seq = toolSequence.length > 0 ? toolSequence : (analysis ? JSON.parse(String(analysis.tool_sequence || '[]')) : [])

      const prompt = `A browser automation run just failed. Analyze it and provide a brief diagnosis plus one specific fix.

Task: ${task}
Error: ${errorMsg || '(no error message — task timed out or stopped)'}
Tool sequence: ${seq.join(' → ') || '(unknown)'}
${flags.length > 0 ? `Heuristic flags: ${flags.join(', ')}` : ''}
${analysis?.summary ? `Post-mortem: ${analysis.summary}` : ''}

Respond in this format:
**Root cause:** [1 sentence]
**Fix:** [1 specific actionable fix — reference the exact tool or rule to change]`

      const response = await client.messages.create({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 512,
        messages: [{ role: 'user', content: prompt }]
      })

      const content = response.content.find(b => b.type === 'text')?.text ?? ''
      if (content) {
        saveMessage(runId, 'assistant', `**Auto-analysis** (triggered after failure)\n\n${content}`, ['auto_analysis'])
      }
    } catch {
      // Fire and forget — ignore errors
    }
  })()
}
