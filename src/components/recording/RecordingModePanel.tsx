import React, { useEffect, useState } from 'react'
import { useRecordingStore } from '../../store/recording.store'
import type { RecordedStep } from '../../../electron/services/workflowSchema'

/**
 * Compact recording controls designed to sit inline in a page header bar.
 * - Idle: "● Record" button
 * - Recording: pulsing red dot + step count + Pause/Resume + Stop + Discard
 */
export function RecordingModePanel() {
  const {
    isRecording,
    isPaused,
    sessionId,
    steps,
    setIsRecording,
    setIsPaused,
    setSessionId,
    addStep,
    reset,
  } = useRecordingStore()

  const [busy, setBusy] = useState(false)

  // Wire up live step events from the main process
  useEffect(() => {
    if (!window.recordingApi) return
    window.recordingApi.onStep((step: RecordedStep) => {
      addStep(step)
    })
    return () => {
      window.recordingApi?.offStepListener()
    }
  }, [addStep])

  async function handleStart() {
    if (!window.recordingApi) return
    setBusy(true)
    try {
      const res = await window.recordingApi.startRecording('', window.location.href)
      if (res.success && res.sessionId) {
        setSessionId(res.sessionId)
        setIsRecording(true)
        setIsPaused(false)
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleStop() {
    if (!window.recordingApi || !sessionId) return
    setBusy(true)
    try {
      await window.recordingApi.stopRecording(sessionId)
      setIsRecording(false)
      // steps remain in store → WorkflowSaveDialog opens
    } finally {
      setBusy(false)
    }
  }

  async function handleDiscard() {
    if (!window.recordingApi || !sessionId) return
    setBusy(true)
    try {
      await window.recordingApi.discardRecording(sessionId)
      reset()
    } finally {
      setBusy(false)
    }
  }

  // Idle — "Record" button
  if (!isRecording) {
    return (
      <button
        onClick={handleStart}
        disabled={busy}
        className="flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary transition-colors no-drag-region disabled:opacity-40"
        title="Start manual workflow recording"
      >
        <span className="w-2 h-2 rounded-full bg-zinc-500 flex-shrink-0" />
        Record
      </button>
    )
  }

  // Recording in progress
  return (
    <div className="flex items-center gap-1 no-drag-region">
      {/* Pulsing dot */}
      <span className="relative flex h-2 w-2 flex-shrink-0 mr-1">
        <span className={`absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 ${isPaused ? '' : 'animate-ping'}`} />
        <span className={`relative inline-flex rounded-full h-2 w-2 ${isPaused ? 'bg-yellow-500' : 'bg-red-500'}`} />
      </span>

      <span className="text-xxs text-zinc-400 font-mono tabular-nums mr-1">
        {steps.length}
      </span>

      {/* Pause / Resume */}
      <button
        onClick={() => setIsPaused(!isPaused)}
        className="px-2 py-1 rounded text-xxs text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary transition-colors"
      >
        {isPaused ? 'Resume' : 'Pause'}
      </button>

      {/* Stop → opens save dialog */}
      <button
        onClick={handleStop}
        disabled={busy}
        className="flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium bg-cyan-600/20 border border-cyan-600/30 text-cyan-400 hover:bg-cyan-600/30 transition-colors disabled:opacity-40"
      >
        Stop
      </button>

      {/* Discard */}
      <button
        onClick={handleDiscard}
        disabled={busy}
        className="px-2 py-1 rounded text-xxs text-zinc-600 hover:text-red-400 transition-colors disabled:opacity-40"
        title="Discard recording"
      >
        ✕
      </button>
    </div>
  )
}
