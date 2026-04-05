/**
 * agentReplannerClient.ts
 *
 * Renderer-side orchestrator for the full Refresh & Replan sequence.
 * Reads current agent state, coordinates IPC calls to the main process,
 * and injects the fresh plan into the running browser agent.
 *
 * New file — does not modify any existing renderer service.
 */

import { useAgentStore } from '../store/agent.store'
import { useReplanStore } from '../store/replan.store'
import { tracker } from './loopDetector'
import type { ActionEntry, LoopReport } from './loopDetector'
import type { PageStateSnapshot, FailureAnalysis, FreshExecutionPlan } from '../../electron/services/agentReplanner'
import type { ReplanEntry } from '../../electron/services/replanHistoryStorage'

// ── captureCurrentState ───────────────────────────────────────────────────────

/**
 * Builds a PageStateSnapshot from the current Zustand agent store state.
 * No IPC call needed — all data is already in the renderer.
 * Does NOT close or navigate the browser.
 *
 * @returns PageStateSnapshot with screenshot, URL, plan, memory, and recent steps
 */
export function captureCurrentState(): PageStateSnapshot {
  const s = useAgentStore.getState()
  const last5Actions = s.steps.slice(-5).map(step => ({
    type: step.type,
    data: step
  }))
  return {
    screenshot: s.currentScreenshot,
    url: s.currentUrl,
    currentPlan: s.currentPlan,
    taskMemory: s.taskMemory,
    last5Actions,
    capturedAt: new Date().toISOString(),
  }
}

// ── stopCurrentExecution ──────────────────────────────────────────────────────

/**
 * Pauses the running browser agent WITHOUT closing the browser or navigating away.
 * The page state is fully preserved. The agent halts at its current micro-step
 * and waits for resumeBrowserTask() to continue.
 *
 * Does NOT cancel the run — it pauses it so the replan message can be injected.
 *
 * @returns Promise that resolves when the pause IPC call completes
 */
export async function stopCurrentExecution(): Promise<void> {
  const api = (window as any).api
  await api.pauseTask()
  // Small delay to let the agent reach a safe halt point before we inject
  await new Promise(r => setTimeout(r, 400))
}

// ── executeReplan ─────────────────────────────────────────────────────────────

/**
 * Feeds the fresh execution plan back to the paused agent.
 * Injects the plan as a user message, then resumes execution.
 * The agent reads the message on its next iteration and follows the new plan.
 *
 * Reattaches learning hooks by keeping the existing agent instance running
 * (does not spawn a new run).
 *
 * @param plan - The FreshExecutionPlan from buildFreshPlan IPC call
 */
export async function executeReplan(plan: FreshExecutionPlan): Promise<void> {
  const api = (window as any).api
  // Inject the replan directive into the agent's message stream
  await api.sendUserMessage(plan.replanMessage)
  // Small delay before resuming so the message is fully queued
  await new Promise(r => setTimeout(r, 200))
  // Resume the paused agent — it will pick up the injected message on next loop
  await api.resumeBrowserTask()
}

// ── runReplanSequence ─────────────────────────────────────────────────────────

/**
 * Orchestrates the full 6-step Refresh & Replan sequence:
 *   1. Capture current page state
 *   2. Stop (pause) the agent
 *   3. Analyze the failure context via Claude
 *   4. Build a fresh execution plan via Claude
 *   5. Inject the plan and resume the agent
 *   6. Persist the replan event to history and agent memory
 *
 * @param originalTask - The task the user originally entered
 * @param loopReport - The LoopReport that triggered the replan (for history)
 * @param onStatus - Callback for status text updates shown in the button
 * @param triggerType - Whether replan was user-initiated or auto-triggered
 */
export async function runReplanSequence(
  originalTask: string,
  loopReport: LoopReport | null,
  onStatus: (msg: string) => void,
  triggerType: 'user' | 'auto' = 'user'
): Promise<void> {
  const api = (window as any).api
  const actionHistory: ActionEntry[] = tracker.getHistory()

  // Step 1: Capture page state
  onStatus('Reading page state…')
  const snapshot = captureCurrentState()

  // Step 2: Stop the agent (pause, keep browser open)
  onStatus('Stopping agent…')
  await stopCurrentExecution()

  // Step 3: Analyze the failure
  onStatus('Analyzing what went wrong…')
  let analysis: FailureAnalysis
  try {
    analysis = await api.replanAnalyze(snapshot, originalTask, actionHistory)
  } catch (err) {
    console.error('[replannerClient] analyze failed:', err)
    analysis = {
      rootCause: String(err),
      pageUnderstanding: 'Analysis unavailable',
      previousMistakes: [],
      avoidanceInstructions: [],
      recommendedApproach: 'Try a different approach on the current page'
    }
  }

  // Step 4: Build fresh plan
  onStatus('Building new plan…')
  let plan: FreshExecutionPlan
  try {
    plan = await api.replanBuildPlan(originalTask, snapshot, analysis)
  } catch (err) {
    console.error('[replannerClient] buildPlan failed:', err)
    plan = {
      steps: [],
      alternativePaths: [],
      avoidInstructions: analysis.avoidanceInstructions,
      replanMessage: `🔄 REPLAN: ${analysis.recommendedApproach}\n\nAvoid: ${analysis.avoidanceInstructions.join(', ')}\n\nOriginal task: ${originalTask}`
    }
  }

  // Step 5: Execute replan (inject message + resume)
  onStatus('Resuming with new approach…')
  await executeReplan(plan)

  // Step 6: Persist to history + feed into agent memory
  try {
    const entry: ReplanEntry = {
      id: `replan_${Date.now()}`,
      timestamp: new Date().toISOString(),
      taskDescription: originalTask || 'Unknown task',
      triggerType,
      loopReport: {
        loopType: loopReport?.loopType ?? 'unknown',
        confidence: loopReport?.confidence ?? 0,
        affectedActionsCount: loopReport?.affectedActions?.length ?? 0,
      },
      failureAnalysis: {
        rootCause: analysis.rootCause,
        previousMistakes: analysis.previousMistakes,
      },
      oldPlanSummary: actionHistory.slice(-3).map(a => `${a.actionType}${a.selector ? `(${a.selector})` : ''}`).join(' → ') || 'No history',
      newPlanSummary: plan.steps.slice(0, 3).map(s => s.description).join(' → ') || analysis.recommendedApproach,
      replanOutcome: 'unknown',
      timeSavedEstimateMs: actionHistory.filter(a => a.resultStatus === 'failure').length * 3000,
      url: snapshot.url,
    }
    await api.replanSaveHistory(entry)
  } catch (err) {
    console.error('[replannerClient] saveHistory failed (non-critical):', err)
  }

  useReplanStore.getState().incrementReplanAttempt()
}
