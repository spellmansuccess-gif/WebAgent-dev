import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { getSqliteDb, dbAll, dbRun } from './database.service'
import type { WorkflowRecording, RecordedStep } from './workflowSchema'

const BACKUP_DIR = path.join(
  os.homedir(), 'Library', 'Application Support', 'web-agent', 'workflow-backups'
)
const MAX_BACKUPS = 5

// Guard: register process exit handlers only once
let _listenersRegistered = false

// ── Row ↔ Domain mappers ─────────────────────────────────────────────────────

function rowToRecording(row: Record<string, unknown>, steps: RecordedStep[]): WorkflowRecording {
  return {
    id: row.id as string,
    name: row.name as string,
    description: (row.description as string) || '',
    tags: JSON.parse((row.tags as string) || '[]'),
    triggerPattern: (row.trigger_pattern as string) || '',
    triggerUrl: (row.trigger_url as string) || '',
    steps,
    runCount: (row.run_count as number) || 0,
    successCount: (row.success_count as number) || 0,
    avgLatencyMs: (row.avg_latency_ms as number) || 0,
    lastRunAt: (row.last_run_at as string) || undefined,
    sourceAgentId: (row.source_agent_id as string) || undefined,
    confidence: (row.confidence as number) || 0,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  }
}

function rowToStep(row: Record<string, unknown>): RecordedStep {
  return {
    id: row.id as string,
    stepNumber: row.step_number as number,
    toolName: row.tool_name as string,
    toolInput: JSON.parse((row.tool_input as string) || '{}'),
    primarySelector: (row.primary_selector as string) || undefined,
    selectorFallbacks: JSON.parse((row.selector_fallbacks as string) || '[]'),
    screenshotBefore: (row.screenshot_before as string) || undefined,
    screenshotAfter: (row.screenshot_after as string) || undefined,
    timingMs: (row.timing_ms as number) || 0,
    result: (row.result as string) || '',
    url: (row.url as string) || '',
    frameContext: (row.frame_context as string) || undefined,
    replayable: row.replayable === 1 || row.replayable === true,
  }
}

function fetchStepsForWorkflow(workflowId: string): RecordedStep[] {
  const rows = dbAll(
    'SELECT * FROM workflow_recorded_steps WHERE workflow_id = ? ORDER BY step_number ASC',
    [workflowId]
  )
  return rows.map(rowToStep)
}

// ── Public API ────────────────────────────────────────────────────────────────

export function saveWorkflowRecording(w: WorkflowRecording): void {
  const now = new Date().toISOString()

  dbRun(
    `INSERT OR REPLACE INTO workflow_recordings
      (id, name, description, tags, trigger_pattern, trigger_url,
       run_count, success_count, avg_latency_ms, last_run_at,
       source_agent_id, confidence, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      w.id,
      w.name,
      w.description,
      JSON.stringify(w.tags),
      w.triggerPattern,
      w.triggerUrl,
      w.runCount,
      w.successCount,
      w.avgLatencyMs,
      w.lastRunAt ?? null,
      w.sourceAgentId ?? null,
      w.confidence,
      w.createdAt || now,
      now,
    ]
  )

  // Delete existing steps then re-insert (better-sqlite3 style)
  dbRun('DELETE FROM workflow_recorded_steps WHERE workflow_id = ?', [w.id])
  for (const step of w.steps) {
    dbRun(
      `INSERT INTO workflow_recorded_steps
        (id, workflow_id, step_number, tool_name, tool_input,
         primary_selector, selector_fallbacks, screenshot_before, screenshot_after,
         timing_ms, result, url, frame_context, replayable)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        step.id || randomUUID(),
        w.id,
        step.stepNumber,
        step.toolName,
        JSON.stringify(step.toolInput),
        step.primarySelector ?? null,
        JSON.stringify(step.selectorFallbacks),
        step.screenshotBefore ?? null,
        step.screenshotAfter ?? null,
        step.timingMs,
        step.result,
        step.url,
        step.frameContext ?? null,
        step.replayable ? 1 : 0,
      ]
    )
  }
}

export function getWorkflowRecording(id: string): WorkflowRecording | null {
  const db = getSqliteDb()
  const row = db.prepare('SELECT * FROM workflow_recordings WHERE id = ?').get(id) as Record<string, unknown> | undefined
  if (!row) return null
  return rowToRecording(row, fetchStepsForWorkflow(id))
}

export function getAllWorkflowRecordings(): WorkflowRecording[] {
  const rows = dbAll('SELECT * FROM workflow_recordings ORDER BY updated_at DESC')
  return rows.map(row => rowToRecording(row, fetchStepsForWorkflow(row.id as string)))
}

export function deleteWorkflowRecording(id: string): void {
  dbRun('DELETE FROM workflow_recorded_steps WHERE workflow_id = ?', [id])
  dbRun('DELETE FROM workflow_recordings WHERE id = ?', [id])
}

export function updateWorkflowStats(id: string, success: boolean, latencyMs: number): void {
  const db = getSqliteDb()
  const row = db.prepare(
    'SELECT run_count, success_count, avg_latency_ms FROM workflow_recordings WHERE id = ?'
  ).get(id) as { run_count: number; success_count: number; avg_latency_ms: number } | undefined
  if (!row) return

  const newRunCount = (row.run_count || 0) + 1
  const newSuccessCount = (row.success_count || 0) + (success ? 1 : 0)
  const newAvg = Math.round(
    ((row.avg_latency_ms || 0) * (row.run_count || 0) + latencyMs) / newRunCount
  )
  const now = new Date().toISOString()

  dbRun(
    `UPDATE workflow_recordings
     SET run_count = ?, success_count = ?, avg_latency_ms = ?, last_run_at = ?, updated_at = ?
     WHERE id = ?`,
    [newRunCount, newSuccessCount, newAvg, now, now, id]
  )
}

export function exportJsonBackup(): void {
  try {
    if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true })
    const recordings = getAllWorkflowRecordings()
    const data = { exportedAt: new Date().toISOString(), count: recordings.length, recordings }
    const ts = Date.now()
    const tmp = path.join(BACKUP_DIR, `backup_${ts}.tmp`)
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
    fs.renameSync(tmp, path.join(BACKUP_DIR, `backup_${ts}.json`))

    // Prune oldest backups beyond MAX_BACKUPS
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => ({ name: f, mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtime.getTime() }))
      .sort((a, b) => b.mtime - a.mtime)
    for (const f of files.slice(MAX_BACKUPS)) {
      try { fs.unlinkSync(path.join(BACKUP_DIR, f.name)) } catch { /* ignore */ }
    }
  } catch (err) {
    console.error('[workflowStorage] exportJsonBackup failed:', err)
  }
}

export function recoverFromBackup(): void {
  try {
    if (!fs.existsSync(BACKUP_DIR)) return
    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.endsWith('.json'))
      .sort()
      .reverse()
    if (!files.length) return
    const latest = path.join(BACKUP_DIR, files[0])
    const data = JSON.parse(fs.readFileSync(latest, 'utf8')) as { recordings: WorkflowRecording[] }
    for (const rec of data.recordings || []) {
      try { saveWorkflowRecording(rec) } catch { /* skip invalid */ }
    }
    console.log(`[workflowStorage] Recovered ${data.recordings?.length ?? 0} recordings from backup`)
  } catch (err) {
    console.error('[workflowStorage] recoverFromBackup failed:', err)
  }
}

export function initWorkflowStorage(): void {
  const db = getSqliteDb()

  // Recover from backup if DB table is empty
  const row = db.prepare('SELECT COUNT(*) as cnt FROM workflow_recordings').get() as { cnt: number }
  if (row.cnt === 0) recoverFromBackup()

  // Register process exit handlers only once to avoid duplicate exports on exit
  if (!_listenersRegistered) {
    _listenersRegistered = true
    process.on('exit', exportJsonBackup)
    process.on('SIGTERM', () => { exportJsonBackup(); process.exit(0) })
    process.on('SIGINT', () => { exportJsonBackup(); process.exit(0) })
  }
}
