/**
 * TaskFailureLearningPanel.tsx
 *
 * Inline panel rendered in the Activity Feed after agent:taskError fires.
 * Lets the user reflect on the failure so the agent can learn from it.
 *
 * Path B escalation — task has already stopped; no resume, just save a lesson.
 */

import React, { useState } from 'react'
import { XCircle, X } from 'lucide-react'

interface Props {
  errorMessage: string
  task: string
  onDismiss: () => void
}

export function TaskFailureLearningPanel({ errorMessage, task, onDismiss }: Props): React.JSX.Element {
  const [guidance, setGuidance] = useState('')
  const [saving, setSaving] = useState(false)
  const [lessonSaved, setLessonSaved] = useState(false)

  async function handleSave() {
    if (!guidance.trim() || saving) return
    setSaving(true)
    const context = `Task: ${task}\nError: ${errorMessage}\nReflection: ${guidance}`
    try {
      await (window as any).api.replanLearnFromFailure({ guidance, context })
    } catch { /* best-effort */ }
    setLessonSaved(true)
    setSaving(false)
    setTimeout(() => onDismiss(), 2000)
  }

  const errorPreview = errorMessage.length > 180 ? errorMessage.slice(0, 180) + '…' : errorMessage

  return (
    <div className="mx-3 mb-3 rounded-lg border border-red-500/25 bg-bg-tertiary overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border-default">
        <XCircle className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />
        <span className="text-xs font-semibold text-text-secondary flex-1">Task Failed</span>
        <button
          onClick={onDismiss}
          className="p-0.5 rounded text-text-tertiary hover:text-text-secondary transition-colors no-drag-region"
          title="Dismiss"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="px-3 py-2.5 space-y-2.5">
        {/* Error summary */}
        <pre className="text-xxs font-mono text-red-300/80 whitespace-pre-wrap leading-relaxed bg-red-500/5 rounded px-2 py-1.5 border border-red-500/10">
          {errorPreview}
        </pre>

        {lessonSaved ? (
          <p className="text-xs text-emerald-400 font-medium text-center py-1">
            ✓ Lesson saved — the agent will do better next time.
          </p>
        ) : (
          <>
            <div>
              <label className="block text-xxs font-semibold text-text-tertiary uppercase tracking-wide mb-1">
                Help the agent learn
              </label>
              <textarea
                rows={3}
                value={guidance}
                onChange={e => setGuidance(e.target.value)}
                placeholder="What went wrong? What should the agent try differently next time?"
                className="w-full bg-bg-primary border border-border-default rounded-lg px-2.5 py-2 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan focus:ring-1 focus:ring-accent-cyan/30 transition-colors resize-none no-drag-region"
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={onDismiss}
                className="px-3 py-1.5 rounded-lg bg-bg-primary border border-border-default text-text-tertiary text-xs font-medium hover:text-text-secondary transition-colors no-drag-region"
              >
                Skip
              </button>
              <button
                onClick={handleSave}
                disabled={!guidance.trim() || saving}
                className="flex-1 px-3 py-1.5 rounded-lg bg-accent-cyan hover:bg-cyan-300 disabled:opacity-40 disabled:cursor-not-allowed text-bg-primary text-xs font-semibold transition-colors no-drag-region"
              >
                {saving ? 'Saving…' : 'Save lesson'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
