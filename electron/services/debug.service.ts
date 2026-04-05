import { dbRun, dbAll } from './database.service'
import { getSettings } from './settings.service'
import Anthropic from '@anthropic-ai/sdk'
import { randomUUID } from 'crypto'

export interface DebugRule {
  id: string
  title: string
  content: string
  scope: 'universal' | 'platform'
  platform_hostname: string
  status: 'pending' | 'applied' | 'rejected'
  source_run_id: string
  created_at: string
}

export interface DebugAnalysis {
  id: string
  run_id: string
  summary: string
  heuristic_flags: string[]
  tool_sequence: string[]
  created_at: string
}

// ── DB helpers ─────────────────────────────────────────────────────────────

export function getAppliedRules(): DebugRule[] {
  return dbAll(
    `SELECT * FROM debug_rules WHERE status = 'applied' ORDER BY created_at ASC`
  ) as unknown as DebugRule[]
}

export function getAllRules(): DebugRule[] {
  return dbAll(
    `SELECT * FROM debug_rules ORDER BY created_at DESC`
  ) as unknown as DebugRule[]
}

export function updateRuleStatus(id: string, status: 'applied' | 'rejected'): void {
  dbRun(`UPDATE debug_rules SET status = ? WHERE id = ?`, [status, id])
}

export function updateRuleContent(id: string, title: string, content: string): void {
  dbRun(`UPDATE debug_rules SET title = ?, content = ? WHERE id = ?`, [title, content, id])
}

export function deleteRule(id: string): void {
  dbRun(`DELETE FROM debug_rules WHERE id = ?`, [id])
}

export function createManualRule(title: string, content: string, scope: 'universal' | 'platform', platformHostname: string): string {
  const id = randomUUID()
  dbRun(
    `INSERT INTO debug_rules (id, title, content, scope, platform_hostname, status, source_run_id, created_at) VALUES (?, ?, ?, ?, ?, 'applied', '', ?)`,
    [id, title, content, scope, platformHostname, new Date().toISOString()]
  )
  return id
}

export function getAnalysisForRun(runId: string): DebugAnalysis | null {
  const rows = dbAll(`SELECT * FROM debug_analyses WHERE run_id = ? LIMIT 1`, [runId])
  if (!rows.length) return null
  const r = rows[0] as any
  return {
    ...r,
    heuristic_flags: JSON.parse(r.heuristic_flags || '[]'),
    tool_sequence: JSON.parse(r.tool_sequence || '[]'),
  }
}

// ── Real-time heuristics ───────────────────────────────────────────────────

export function checkHeuristics(toolSequence: string[]): string[] {
  const flags: string[] = []
  if (toolSequence.length < 2) return flags

  // Consecutive extract_content (3+ in a row)
  const last3 = toolSequence.slice(-3)
  if (last3.length >= 3 && last3.every(t => t === 'extract_content')) {
    flags.push('extract_content called 3+ times in a row without page change')
  }

  // Coordinate click used before any click_element attempt
  const coordIdx = toolSequence.findIndex(t => t === 'click')
  const semanticIdx = toolSequence.findIndex(t => t === 'click_element')
  if (coordIdx !== -1 && (semanticIdx === -1 || coordIdx < semanticIdx)) {
    flags.push('coordinate click (click) used before semantic click_element was attempted')
  }

  // Same tool 4+ consecutive times
  const last4 = toolSequence.slice(-4)
  if (last4.length >= 4 && last4.every(t => t === last4[0]) && last4[0] !== 'screenshot') {
    flags.push(`same tool "${last4[0]}" called 4+ consecutive times without progress`)
  }

  // screenshot back-to-back (likely not needed)
  const last2 = toolSequence.slice(-2)
  if (last2.length === 2 && last2.every(t => t === 'screenshot')) {
    flags.push('screenshot taken twice in a row without any action between them')
  }

  return flags
}

// ── Post-mortem LLM analysis ───────────────────────────────────────────────

export function schedulePostMortem(
  runId: string,
  task: string,
  toolSequence: string[],
  finalStatus: 'completed' | 'error',
  errorMsg: string,
): void {
  const settings = getSettings()
  if (!settings.anthropicApiKey) return

  const heuristicFlags = checkHeuristics(toolSequence)

  // Persist analysis skeleton immediately (LLM summary added async)
  const analysisId = randomUUID()
  try {
    dbRun(
      `INSERT INTO debug_analyses (id, run_id, summary, heuristic_flags, tool_sequence, created_at) VALUES (?, ?, '', ?, ?, ?)`,
      [
        analysisId,
        runId,
        JSON.stringify(heuristicFlags),
        JSON.stringify(toolSequence.slice(-60)),
        new Date().toISOString(),
      ]
    )
  } catch (e) {
    console.warn('[debug.postMortem] DB insert failed:', e)
    return
  }

  const client = new Anthropic({ apiKey: settings.anthropicApiKey, timeout: 60_000 })
  const abortCtrl = new AbortController()
  setTimeout(() => abortCtrl.abort(), 55_000)

  const toolSample = toolSequence.slice(-40).join(' → ')
  const statusLine = finalStatus === 'error' ? `Failed — Error: ${errorMsg.slice(0, 200)}` : 'Completed successfully'

  client.messages.create(
    {
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 800,
      messages: [{
        role: 'user',
        content: `You are a browser automation debugger reviewing an agent run to improve future performance.

Task: ${task.slice(0, 300)}
Status: ${statusLine}
Tool sequence (last 40 steps): ${toolSample}
${heuristicFlags.length > 0 ? `Detected heuristic issues:\n${heuristicFlags.map(f => `- ${f}`).join('\n')}` : ''}

Respond in JSON only (no markdown fences):
{
  "summary": "2-3 sentence analysis of what happened, what caused any failures, and what could be improved",
  "rules": [
    {
      "title": "Short descriptive title (max 60 chars)",
      "content": "Specific actionable instruction for the agent to follow in the future (max 300 chars)",
      "scope": "universal",
      "platform_hostname": ""
    }
  ]
}

Rules array should have 0-3 items. Only suggest rules that address clear, repeated, or preventable problems. If the run was clean, return an empty rules array. For platform-specific rules, set scope to "platform" and provide the hostname (e.g. "codefinity.com"). For universal rules, leave platform_hostname empty.`
      }]
    },
    { signal: abortCtrl.signal }
  ).then(resp => {
    try {
      const text = (resp.content.find(b => b.type === 'text') as any)?.text ?? ''
      const parsed = JSON.parse(text.replace(/^```json\n?/, '').replace(/\n?```$/, ''))

      dbRun(`UPDATE debug_analyses SET summary = ? WHERE id = ?`, [parsed.summary ?? '', analysisId])

      const suggestedRules: any[] = parsed.rules ?? []
      for (const rule of suggestedRules.slice(0, 3)) {
        if (!rule.title || !rule.content) continue
        dbRun(
          `INSERT INTO debug_rules (id, title, content, scope, platform_hostname, status, source_run_id, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
          [
            randomUUID(),
            String(rule.title).slice(0, 100),
            String(rule.content).slice(0, 500),
            rule.scope === 'platform' ? 'platform' : 'universal',
            String(rule.platform_hostname ?? ''),
            runId,
            new Date().toISOString(),
          ]
        )
      }
    } catch (e) {
      console.warn('[debug.postMortem] parse/save error:', e)
    }
  }).catch(e => {
    if (e?.name !== 'AbortError') console.warn('[debug.postMortem] API error:', e?.message)
  })
}
