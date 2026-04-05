/**
 * replanHistoryStorage.ts
 *
 * Persists every replan event to ~/WebAgent/memory/replanHistory.json
 * using the same atomic temp→rename write strategy as workflowStorage.ts.
 *
 * New file — does not modify any existing service.
 */

import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'

const HISTORY_DIR = path.join(os.homedir(), 'WebAgent', 'memory')
const HISTORY_PATH = path.join(HISTORY_DIR, 'replanHistory.json')
const MAX_ENTRIES = 200

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ReplanEntry {
  id: string
  timestamp: string
  taskDescription: string
  triggerType: 'user' | 'auto'
  loopReport: {
    loopType: string
    confidence: number
    affectedActionsCount: number
  }
  failureAnalysis: {
    rootCause: string
    previousMistakes: string[]
  }
  oldPlanSummary: string
  newPlanSummary: string
  replanOutcome: 'success' | 'failure' | 'unknown'
  timeSavedEstimateMs: number
  url: string
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function ensureDir(): void {
  if (!fs.existsSync(HISTORY_DIR)) {
    fs.mkdirSync(HISTORY_DIR, { recursive: true })
  }
}

function readHistory(): ReplanEntry[] {
  try {
    if (!fs.existsSync(HISTORY_PATH)) return []
    return JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8')) as ReplanEntry[]
  } catch {
    return []
  }
}

function atomicWrite(entries: ReplanEntry[]): void {
  ensureDir()
  const tmp = HISTORY_PATH + '.tmp'
  try {
    fs.writeFileSync(tmp, JSON.stringify(entries, null, 2), 'utf8')
    fs.renameSync(tmp, HISTORY_PATH)
  } catch (err) {
    try { fs.unlinkSync(tmp) } catch { /* ignore cleanup error */ }
    throw err
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Appends a new replan event to the persistent history log.
 * Trims to MAX_ENTRIES, oldest first.
 *
 * @param entry - The replan event record to persist
 */
export async function saveReplanEntry(entry: ReplanEntry): Promise<void> {
  try {
    const history = readHistory()
    history.unshift(entry)
    atomicWrite(history.slice(0, MAX_ENTRIES))
  } catch (err) {
    console.error('[replanHistoryStorage] saveReplanEntry error:', err)
    throw err
  }
}

/**
 * Returns all recorded replan events, newest first.
 *
 * @returns Array of ReplanEntry objects
 */
export async function getReplanHistory(): Promise<ReplanEntry[]> {
  try {
    return readHistory()
  } catch (err) {
    console.error('[replanHistoryStorage] getReplanHistory error:', err)
    return []
  }
}

/**
 * Updates the outcome of the most recent replan entry for a given task.
 * Called when the agent either completes or fails after a replan.
 *
 * @param taskDescription - Task to match (partial match)
 * @param outcome - The new outcome value
 */
export async function updateReplanOutcome(
  taskDescription: string,
  outcome: 'success' | 'failure'
): Promise<void> {
  try {
    const history = readHistory()
    const idx = history.findIndex(e =>
      e.replanOutcome === 'unknown' &&
      e.taskDescription.includes(taskDescription.slice(0, 30))
    )
    if (idx !== -1) {
      history[idx].replanOutcome = outcome
      atomicWrite(history)
    }
  } catch (err) {
    console.error('[replanHistoryStorage] updateReplanOutcome error:', err)
  }
}

/**
 * Exports the history as a Markdown summary string.
 * Used for the Workflows page Replan Log panel.
 *
 * @returns Markdown string with replan history
 */
export function generateReplanReport(): string {
  const history = readHistory()
  if (!history.length) return '# Replan History\n\nNo replans recorded yet.'

  const successes = history.filter(e => e.replanOutcome === 'success').length
  const failures = history.filter(e => e.replanOutcome === 'failure').length
  const rate = history.length > 0 ? Math.round((successes / history.length) * 100) : 0

  const lines = [
    '# Replan History',
    '',
    `**Total Replans:** ${history.length}  |  **Success Rate:** ${rate}%  |  **Successes:** ${successes}  |  **Failures:** ${failures}`,
    '',
    '## Recent Events',
    '',
  ]

  for (const e of history.slice(0, 20)) {
    const icon = e.replanOutcome === 'success' ? '✅' : e.replanOutcome === 'failure' ? '❌' : '⏳'
    const date = new Date(e.timestamp).toLocaleString()
    lines.push(`### ${icon} ${e.taskDescription.slice(0, 60)}`)
    lines.push(`*${date} · ${e.triggerType === 'user' ? 'User triggered' : 'Auto triggered'}*`)
    lines.push('')
    lines.push(`- **Loop type:** ${e.loopReport.loopType} (confidence: ${e.loopReport.confidence}%)`)
    lines.push(`- **Root cause:** ${e.failureAnalysis.rootCause}`)
    lines.push(`- **Old approach:** ${e.oldPlanSummary}`)
    lines.push(`- **New approach:** ${e.newPlanSummary}`)
    lines.push(`- **Outcome:** ${e.replanOutcome}`)
    lines.push('')
  }

  return lines.join('\n')
}
