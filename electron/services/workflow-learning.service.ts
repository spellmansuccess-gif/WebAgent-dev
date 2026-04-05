import Anthropic from '@anthropic-ai/sdk'
import { randomUUID } from 'crypto'
import type { IpcMainInvokeEvent } from 'electron'
import { dbAll, dbRun } from './database.service'
import { getSettings } from './settings.service'

function now(): string {
  return new Date().toISOString()
}

function taskKey(task: string): string {
  return task.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 120)
}

function taskSimilarity(a: string, b: string): number {
  if (!a || !b) return 0
  const words = (s: string) => new Set(s.split(/\W+/).filter((w) => w.length > 3))
  const wA = words(a)
  const wB = words(b)
  if (wA.size === 0 || wB.size === 0) return 0
  let overlap = 0
  wA.forEach((w) => { if (wB.has(w)) overlap++ })
  return overlap / Math.max(wA.size, wB.size)
}

interface LearnedStep {
  type: string
  label: string
  config: Record<string, unknown>
}

interface SynthesisResult {
  name: string
  description: string
  steps: LearnedStep[]
}

async function synthesizeWorkflow(
  apiKey: string,
  agentId: string,
  task: string,
  summary: string,
  latencyMs: number,
  context: { targetUrl?: string; notes?: string[]; clickedElements?: string[] },
  existing: { steps: LearnedStep[]; runCount: number; avgLatencyMs: number } | null
): Promise<SynthesisResult> {
  const fallback: SynthesisResult = {
    name: task.slice(0, 50),
    description: summary.slice(0, 120),
    steps: [{
      type: 'agent',
      label: task.slice(0, 60),
      config: { agent_id: agentId, prompt: task, output_var: 'result' }
    }]
  }

  const urlHint = context.targetUrl ? `\nStarting URL: ${context.targetUrl}` : ''
  const notesHint = context.notes?.length ? `\nAgent notes: ${context.notes.slice(0, 5).join('; ')}` : ''
  const clickedHint = context.clickedElements?.length
    ? `\nKey interactions: ${context.clickedElements.slice(0, 8).join(' → ')}`
    : ''
  const runHistory = existing
    ? `\nPrevious runs: ${existing.runCount} | avg latency: ${Math.round(existing.avgLatencyMs / 1000)}s`
    : ''
  const prevSteps = existing?.steps.length
    ? `\nExisting workflow steps to improve upon:\n${JSON.stringify(existing.steps, null, 2)}`
    : ''

  const prompt = `An AI agent just completed this task:

Task: "${task}"
Result: "${summary.slice(0, 350)}"
This run took: ${Math.round(latencyMs / 1000)}s${runHistory}${urlHint}${notesHint}${clickedHint}${prevSteps}

Create an optimized, reusable workflow that accomplishes this task efficiently in the future. The workflow should:
- Break the task into specific, focused steps
- Use {{variableName}} placeholders where inputs may vary between runs
- Be faster by pre-defining the exact approach
- Improve on existing steps if shown above

Return ONLY valid JSON (no markdown, no explanation):
{
  "name": "Short workflow name under 50 chars",
  "description": "One sentence describing what it does",
  "steps": [
    { "type": "agent", "label": "Step label", "config": { "agent_id": "${agentId}", "prompt": "focused prompt", "output_var": "result" } }
  ]
}

Available step types and their config shapes:
- agent: { "agent_id": "${agentId}", "prompt": "...", "output_var": "varname" }
- task:  { "title": "...", "priority": "medium", "wait_for_completion": false }
- notify: { "message": "..." }
- condition: { "expression": "js boolean expression using {{vars}}" }
- delay: { "duration_ms": 2000 }
- transform: { "expression": "js expression", "output_var": "varname" }

Keep it to 1–4 steps. At least one must be an agent step.`

  try {
    const client = new Anthropic({ apiKey, timeout: 25000 })
    const msg = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 800,
      messages: [{ role: 'user', content: prompt }]
    })
    const text = msg.content?.length > 0 && msg.content[0].type === 'text' ? msg.content[0].text : ''
    const jsonMatch = text.match(/\{[\s\S]*\}/)
    if (!jsonMatch) return fallback
    const parsed = JSON.parse(jsonMatch[0])
    return {
      name: (parsed.name as string || task).slice(0, 50),
      description: parsed.description as string || '',
      steps: Array.isArray(parsed.steps) && parsed.steps.length > 0 ? parsed.steps as LearnedStep[] : fallback.steps
    }
  } catch {
    return fallback
  }
}

async function doLearn(
  event: IpcMainInvokeEvent,
  agentId: string,
  task: string,
  summary: string,
  latencyMs: number,
  context: { targetUrl?: string; notes?: string[]; clickedElements?: string[] }
): Promise<void> {
  const settings = getSettings()
  if (!settings.anthropicApiKey) return

  const key = taskKey(task)

  // Find all auto-generated workflows for this agent
  const candidates = dbAll(
    `SELECT w.id, w.name, w.trigger_config,
       (SELECT COUNT(*) FROM workflow_runs wr WHERE wr.workflow_id=w.id AND wr.status='completed') as run_count,
       (SELECT COALESCE(AVG(CAST(json_extract(wr.variables,'$.latency_ms') AS REAL)), 0)
          FROM workflow_runs wr WHERE wr.workflow_id=w.id AND wr.status='completed') as avg_latency
     FROM workflows w
     WHERE json_extract(w.trigger_config,'$.auto_generated')=1
       AND json_extract(w.trigger_config,'$.source_agent_id')=?
     ORDER BY w.updated_at DESC`,
    [agentId]
  )

  // Find best-matching existing workflow by task similarity
  let match: Record<string, unknown> | null = null
  let bestScore = 0
  for (const row of candidates) {
    let cfg: Record<string, unknown> = {}
    try { cfg = JSON.parse(row.trigger_config as string) } catch {}
    const score = taskSimilarity(key, (cfg.task_pattern as string) ?? '')
    if (score > bestScore && score >= 0.35) {
      bestScore = score
      match = row
    }
  }

  const matchCfg: Record<string, unknown> = match
    ? (() => { try { return JSON.parse(match.trigger_config as string) } catch { return {} } })()
    : {}

  const existingInfo = match
    ? {
        steps: (matchCfg.synthesized_steps as LearnedStep[]) ?? [],
        runCount: (match.run_count as number) ?? 0,
        avgLatencyMs: (match.avg_latency as number) > 0 ? (match.avg_latency as number) : latencyMs
      }
    : null

  const synthesized = await synthesizeWorkflow(
    settings.anthropicApiKey,
    agentId,
    task,
    summary,
    latencyMs,
    context,
    existingInfo
  )

  const ts = now()
  const runCount = existingInfo ? existingInfo.runCount + 1 : 1
  const triggerConfig = JSON.stringify({
    auto_generated: 1,
    source_agent_id: agentId,
    task_pattern: key,
    last_latency_ms: latencyMs,
    synthesized_steps: synthesized.steps
  })
  const description = synthesized.description
    ? `${synthesized.description} • ${Math.round(latencyMs / 1000)}s • ${runCount} run${runCount !== 1 ? 's' : ''}`
    : `Auto-optimized • ${Math.round(latencyMs / 1000)}s • ${runCount} run${runCount !== 1 ? 's' : ''}`

  if (match) {
    const prevAvg = existingInfo!.avgLatencyMs
    const improved = latencyMs < prevAvg * 0.9  // 10%+ faster = rebuild steps

    dbRun(
      'UPDATE workflows SET name=?,description=?,trigger_config=?,updated_at=? WHERE id=?',
      [synthesized.name, description, triggerConfig, ts, match.id]
    )

    // Rebuild steps when improved or on every 3rd run to keep optimizing
    if (improved || runCount % 3 === 0) {
      dbRun('DELETE FROM workflow_steps WHERE workflow_id=?', [match.id])
      synthesized.steps.forEach((step, idx) => {
        dbRun(
          'INSERT INTO workflow_steps (id,workflow_id,step_order,type,label,config,on_failure,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
          [randomUUID(), match!.id as string, idx, step.type, step.label, JSON.stringify(step.config), 'skip', ts, ts]
        )
      })
    }

    event.sender.send('workflow:learned', { workflowId: match.id, agentId, improved })
  } else {
    // Create new auto-generated workflow
    const workflowId = randomUUID()
    dbRun(
      'INSERT INTO workflows (id,name,description,trigger_type,trigger_config,input_schema,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,1,?,?)',
      [workflowId, synthesized.name, description, 'manual', triggerConfig, '[]', ts, ts]
    )
    synthesized.steps.forEach((step, idx) => {
      dbRun(
        'INSERT INTO workflow_steps (id,workflow_id,step_order,type,label,config,on_failure,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
        [randomUUID(), workflowId, idx, step.type, step.label, JSON.stringify(step.config), 'skip', ts, ts]
      )
    })

    event.sender.send('workflow:learned', { workflowId, agentId, improved: false })
  }
}

export function learnFromBrowserRun(
  event: IpcMainInvokeEvent,
  params: {
    agentId: string
    task: string
    summary: string
    latencyMs: number
    memory: { targetUrl?: string; currentUrl?: string; notes?: string[]; clickedElements?: string[] }
  }
): void {
  doLearn(
    event,
    params.agentId,
    params.task,
    params.summary,
    params.latencyMs,
    {
      targetUrl: params.memory.targetUrl || params.memory.currentUrl,
      notes: params.memory.notes,
      clickedElements: params.memory.clickedElements
    }
  ).catch(console.error)
}

export function learnFromTextRun(
  event: IpcMainInvokeEvent,
  params: {
    agentId: string
    task: string
    summary: string
    latencyMs: number
  }
): void {
  doLearn(event, params.agentId, params.task, params.summary, params.latencyMs, {}).catch(console.error)
}
