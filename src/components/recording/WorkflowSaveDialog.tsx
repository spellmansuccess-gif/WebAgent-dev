import React, { useState, useEffect } from 'react'
import { useRecordingStore } from '../../store/recording.store'
import { useWorkflowLibraryStore } from '../../store/workflowLibrary.store'
import { RecordingStepEditor } from './RecordingStepEditor'
import type { RecordedStep, WorkflowRecording } from '../../../electron/services/workflowSchema'
export function WorkflowSaveDialog() {
  const { isRecording, steps, sessionId, setSteps, reset } = useRecordingStore()
  const { refreshLibrary } = useWorkflowLibraryStore()

  const [name, setName] = useState('')
  const [localSteps, setLocalSteps] = useState<RecordedStep[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Show when recording has stopped but we have steps
  const isOpen = !isRecording && steps.length > 0

  useEffect(() => {
    if (isOpen) {
      setLocalSteps([...steps])
      setName(`Recording ${new Date().toLocaleDateString()}`)
      setError(null)
    }
  }, [isOpen])

  if (!isOpen) return null

  async function handleSave() {
    if (!window.recordingApi) return
    setSaving(true)
    setError(null)
    try {
      const now = new Date().toISOString()
      const recording: WorkflowRecording = {
        id: crypto.randomUUID(),
        name: name.trim() || `Recording ${new Date().toLocaleDateString()}`,
        description: 'Manually recorded workflow',
        tags: ['manual-recording'],
        triggerPattern: name.trim(),
        triggerUrl: window.location.href,
        steps: localSteps.map((s, i) => ({ ...s, id: crypto.randomUUID(), stepNumber: i + 1 })),
        runCount: 0,
        successCount: 0,
        avgLatencyMs: 0,
        confidence: 1.0,
        createdAt: now,
        updatedAt: now,
      }
      const res = await window.recordingApi.saveRecording(recording)
      if (!res.success) {
        setError(res.error ?? 'Save failed')
        return
      }
      await refreshLibrary()
      reset()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  async function handleDiscard() {
    if (sessionId && window.recordingApi) {
      await window.recordingApi.discardRecording(sessionId).catch(() => {})
    }
    reset()
  }

  function handleStepsChange(updated: RecordedStep[]) {
    setLocalSteps(updated)
    setSteps(updated)
    // Sync edits back to session if possible
    if (sessionId && window.recordingApi) {
      window.recordingApi.updateSteps(sessionId, updated).catch(() => {})
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="w-[520px] max-h-[80vh] flex flex-col rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100">Save Recorded Workflow</h2>
          <span className="text-xs text-zinc-500">{localSteps.length} step{localSteps.length !== 1 ? 's' : ''}</span>
        </div>

        {/* Body */}
        <div className="flex flex-col gap-4 px-6 py-4 flex-1 overflow-y-auto">
          {/* Name input */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-zinc-400">Workflow name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Enter a name…"
              className="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-sm text-zinc-200 placeholder-zinc-600 outline-none focus:border-cyan-600 transition-colors"
            />
          </div>

          {/* Step editor */}
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-zinc-400">Steps (drag to reorder, click ✕ to delete)</label>
            <RecordingStepEditor steps={localSteps} onChange={handleStepsChange} />
          </div>

          {error && (
            <p className="text-xs text-red-400">{error}</p>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-zinc-800 flex items-center justify-between">
          <button
            onClick={handleDiscard}
            className="text-xs text-zinc-500 hover:text-red-400 transition-colors"
          >
            Discard recording
          </button>
          <button
            onClick={handleSave}
            disabled={saving || localSteps.length === 0}
            className="text-xs font-medium px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? 'Saving…' : 'Save to Library'}
          </button>
        </div>
      </div>
    </div>
  )
}
