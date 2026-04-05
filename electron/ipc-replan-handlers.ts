/**
 * ipc-replan-handlers.ts
 *
 * Registers IPC channels for the Smart Refresh & Replan system.
 * Called from bootstrap-replan.ts at startup.
 *
 * New file — zero modifications to existing handlers or services.
 *
 * Channels registered:
 *   replan:analyze        → analyzeFailureContext(snapshot, task, history)
 *   replan:buildPlan      → buildFreshPlan(task, snapshot, analysis)
 *   replan:saveHistory    → saveReplanEntry(entry)
 *   replan:getHistory     → getReplanHistory()
 *   replan:updateOutcome  → updateReplanOutcome(task, outcome)
 *   replan:report         → generateReplanReport()
 */

import { ipcMain } from 'electron'
import Anthropic from '@anthropic-ai/sdk'
import {
  analyzeFailureContext,
  buildFreshPlan,
  type PageStateSnapshot,
  type ActionEntry,
  type FailureAnalysis,
} from './services/agentReplanner'
import {
  saveReplanEntry,
  getReplanHistory,
  updateReplanOutcome,
  generateReplanReport,
  type ReplanEntry,
} from './services/replanHistoryStorage'
import { persistLesson, distillLesson } from './services/learning.service'
import { getSettings } from './services/settings.service'

export function setupReplanIPC(): void {
  /**
   * Analyze a failure: given a page snapshot + action history, return structured
   * root-cause analysis and recovery instructions.
   */
  ipcMain.handle(
    'replan:analyze',
    async (_event, snapshot: PageStateSnapshot, task: string, history: ActionEntry[]) => {
      try {
        return await analyzeFailureContext(snapshot, task, history)
      } catch (err) {
        console.error('[ipc-replan] replan:analyze error:', err)
        return {
          rootCause: String(err),
          pageUnderstanding: 'Analysis failed',
          previousMistakes: [],
          avoidanceInstructions: [],
          recommendedApproach: 'Retry manually'
        }
      }
    }
  )

  /**
   * Build a fresh execution plan from the failure analysis.
   * Returns a FreshExecutionPlan with ordered steps + a replanMessage string.
   */
  ipcMain.handle(
    'replan:buildPlan',
    async (_event, task: string, snapshot: PageStateSnapshot, analysis: FailureAnalysis) => {
      try {
        return await buildFreshPlan(task, snapshot, analysis)
      } catch (err) {
        console.error('[ipc-replan] replan:buildPlan error:', err)
        return {
          steps: [],
          alternativePaths: [],
          avoidInstructions: [],
          replanMessage: `🔄 REPLAN: ${analysis.recommendedApproach}`
        }
      }
    }
  )

  /**
   * Persist a replan event to ~/WebAgent/memory/replanHistory.json.
   */
  ipcMain.handle('replan:saveHistory', async (_event, entry: ReplanEntry) => {
    try {
      await saveReplanEntry(entry)

      // Feed a lesson into agent memory so future runs benefit from this recovery
      try {
        const domain = new URL(entry.url).hostname
        const lesson = `On ${domain}: "${entry.failureAnalysis.rootCause.slice(0, 80)}" — fixed by: ${entry.newPlanSummary.slice(0, 80)}`
        persistLesson(lesson, domain)
      } catch (err) { console.warn('[ipc-replan] lesson extraction failed:', err) }

      return { success: true }
    } catch (err) {
      console.error('[ipc-replan] replan:saveHistory error:', err)
      return { success: false, error: String(err) }
    }
  })

  /**
   * Retrieve all persisted replan history entries.
   */
  ipcMain.handle('replan:getHistory', async () => {
    try {
      return await getReplanHistory()
    } catch (err) {
      console.error('[ipc-replan] replan:getHistory error:', err)
      return []
    }
  })

  /**
   * Update the outcome (success/failure) of the most recent replan for a task.
   * Called when the agent completes or errors after a replan.
   */
  ipcMain.handle(
    'replan:updateOutcome',
    async (_event, taskDescription: string, outcome: 'success' | 'failure') => {
      try {
        await updateReplanOutcome(taskDescription, outcome)
        return { success: true }
      } catch (err) {
        console.error('[ipc-replan] replan:updateOutcome error:', err)
        return { success: false, error: String(err) }
      }
    }
  )

  /**
   * Learn a lesson from a task failure or loop escalation.
   * Distills user guidance into a concise lesson via Claude and persists it.
   */
  ipcMain.handle('replan:learnFromFailure', async (_event, payload: { guidance: string; context: string }) => {
    try {
      const apiKey = getSettings().anthropicApiKey
      if (!apiKey) {
        const fallback = payload.guidance.split(' ').slice(0, 20).join(' ')
        persistLesson(fallback)
        return { success: true, lesson: fallback }
      }
      const client = new Anthropic({ apiKey })
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), 30_000)
      let lesson: string | null
      try {
        lesson = await distillLesson(client, payload.context, controller.signal)
      } finally {
        clearTimeout(timeoutId)
      }
      const toSave = lesson ?? payload.guidance.split(' ').slice(0, 20).join(' ')
      persistLesson(toSave)
      return { success: true, lesson: toSave }
    } catch (err) {
      console.error('[ipc-replan] learnFromFailure error:', err)
      return { success: false, lesson: null }
    }
  })

  /**
   * Generate a Markdown report of all replan history.
   */
  ipcMain.handle('replan:report', () => {
    try {
      return generateReplanReport()
    } catch (err) {
      console.error('[ipc-replan] replan:report error:', err)
      return '# Replan History\n\nError generating report.'
    }
  })
}
