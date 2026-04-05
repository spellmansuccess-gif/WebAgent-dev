/**
 * useSubAgentListeners.ts
 *
 * React hook that intercepts sub-agent and search event types arriving via
 * the existing window.api.onAgentStep subscription and dispatches them to
 * useSubAgentStore.
 *
 * DESIGN: The existing onAgentStep in AgentPage.tsx calls addStep() for
 * every step (including subagent:* and search:* types).  This hook registers
 * a SECOND onAgentStep listener that additionally dispatches to the subagent
 * store.  Both listeners fire because ipcRenderer.on is additive.
 *
 * Call this hook ONCE at the top level of the component that mounts when an
 * agent run starts (e.g. alongside the existing onAgentStep subscription in
 * WebAutomationAgent.tsx or AgentPage.tsx).
 *
 * Cleanup: The existing offVisualAgentListeners() call in the parent component
 * removes ALL agent:step listeners, including this one, so no extra teardown
 * is needed.
 *
 * @param parentRunId  The current active parent run ID (or null when idle)
 */

import { useEffect, useRef } from 'react'
import { useSubAgentStore } from '../store/subagent.store'

export function useSubAgentListeners(parentRunId: string | null): void {
  const {
    recordSpawn, recordProgress, recordStep, recordComplete,
    recordError, recordDismissed,
    recordSearchStart, recordSearchResult, recordSearchError,
    recordOrchestratorPlan, recordOrchestratorStage, recordOrchestratorComplete,
    clearForRun,
  } = useSubAgentStore()

  // Component-local ref guard: prevents duplicate registration on the same
  // mount cycle but resets on unmount so re-mounts re-register correctly.
  // Using a ref (not module-level state) so offVisualAgentListeners() in the
  // parent can clear all agent:step listeners and this hook will re-register
  // on the next mount without being blocked by a stale module-level flag.
  const listenerInstalledRef = useRef(false)
  // Note: parentRunId is read from the IPC message (step.runId) inside the
  // listener, so no ref tracking of it is needed here.

  useEffect(() => {
    if (listenerInstalledRef.current) return
    if (!(window as any).api?.onAgentStep) return
    listenerInstalledRef.current = true

    ;(window as any).api.onAgentStep((step: { runId: string; type: string; data: unknown }) => {
      const { type, data, runId } = step

      // Sub-agent lifecycle events
      if (type === 'subagent:spawned') {
        const d = data as any
        recordSpawn({
          parentRunId: runId,
          subRunId: d.subRunId,
          role: d.role,
          task: d.task,
          spawnedAt: d.spawnedAt ?? new Date().toISOString(),
        })
        return
      }

      if (type === 'subagent:progress') {
        const d = data as any
        recordProgress({
          parentRunId: runId,
          subRunId: d.subRunId,
          role: d.role ?? '',
          progress: d.progress ?? 0,
          currentStep: d.currentStep ?? '',
        })
        return
      }

      if (type === 'subagent:step') {
        const d = data as any
        recordStep({
          parentRunId: runId,
          subRunId: d.subRunId,
          stepType: d.stepType ?? '',
          stepData: d.stepData,
        })
        return
      }

      if (type === 'subagent:complete') {
        const d = data as any
        recordComplete({
          parentRunId: runId,
          subRunId: d.subRunId,
          role: d.role ?? '',
          result: d.result ?? '',
          latencyMs: d.latencyMs ?? 0,
          screenshot: d.screenshot,
        })
        return
      }

      if (type === 'subagent:error') {
        const d = data as any
        recordError({
          parentRunId: runId,
          subRunId: d.subRunId,
          role: d.role ?? '',
          error: d.error ?? '',
          recovery: d.recovery ?? '',
        })
        return
      }

      if (type === 'subagent:dismissed') {
        const d = data as any
        recordDismissed({ subRunId: d.subRunId })
        return
      }

      // Background search events
      if (type === 'search:started') {
        const d = data as any
        recordSearchStart({ searchId: d.searchId ?? runId, query: d.query ?? '', parentRunId: d.parentRunId ?? runId })
        return
      }

      if (type === 'search:result') {
        const d = data as any
        recordSearchResult({
          searchId: d.searchId ?? runId,
          query: d.query ?? '',
          summary: d.summary ?? '',
          sources: d.sources ?? [],
          parentRunId: d.parentRunId ?? runId,
        })
        return
      }

      if (type === 'search:error') {
        const d = data as any
        recordSearchError({ searchId: d.searchId ?? runId, query: d.query ?? '', error: d.error ?? '', parentRunId: d.parentRunId ?? runId })
        return
      }

      // Orchestrator events
      if (type === 'orchestrator:plan') {
        const d = data as any
        recordOrchestratorPlan(
          { planId: d.planId, task: d.task, stages: d.stages, steps: d.steps ?? [] },
          runId
        )
        return
      }

      if (type === 'orchestrator:stage') {
        const d = data as any
        recordOrchestratorStage({ planId: d.planId, stage: d.stage, totalStages: d.totalStages })
        return
      }

      if (type === 'orchestrator:complete') {
        const d = data as any
        recordOrchestratorComplete({
          planId: d.planId,
          success: d.success,
          summary: d.summary ?? '',
          stepsCompleted: d.stepsCompleted ?? 0,
          stepsFailed: d.stepsFailed ?? 0,
        })
        return
      }
    })

    return () => {
      // Reset on unmount so the next mount re-registers the listener
      listenerInstalledRef.current = false
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Clear store data when a new run starts
  useEffect(() => {
    if (parentRunId) clearForRun(parentRunId)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentRunId])
}
