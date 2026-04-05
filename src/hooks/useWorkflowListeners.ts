import { useEffect } from 'react'
import * as workflowCapture from '../services/workflowCapture'
import { useWorkflowLibraryStore } from '../store/workflowLibrary.store'

// Module-level guard: prevents duplicate listener registration on re-mount
let _workflowListenersRegistered = false

export function useWorkflowListeners(currentRunId: string | null, task: string): void {
  const { refreshLibrary, setIsRecording, setActiveRunId } = useWorkflowLibraryStore()

  // Mount agent:step and agent:taskComplete listeners once per app lifetime
  useEffect(() => {
    if (_workflowListenersRegistered) return
    _workflowListenersRegistered = true

    const api = (window as any).api

    api.onAgentStep((step: { runId: string; type: string; data: unknown }) => {
      workflowCapture.recordStep(step.runId, step.type, step.data)
    })

    api.onAgentTaskComplete(async ({ runId }: { runId: string }) => {
      const session = workflowCapture.stopAndGetRecording(runId)
      setIsRecording(false)
      setActiveRunId(null)

      if (session) {
        const recording = session.toWorkflowRecording()
        const replayableCount = recording.steps.filter(s => s.replayable).length
        if (replayableCount >= 2) {
          try {
            await api.workflowSaveRecording(recording)
            await refreshLibrary()
          } catch (err) {
            console.error('[useWorkflowListeners] failed to save recording:', err)
          }
        }
      }
    })

    return () => { _workflowListenersRegistered = false }
  }, [])

  // Start a new recording session when runId changes
  useEffect(() => {
    if (currentRunId && task) {
      workflowCapture.startRecording(currentRunId, task, window.location.href)
      setIsRecording(true)
      setActiveRunId(currentRunId)
    }
  }, [currentRunId, task])
}
