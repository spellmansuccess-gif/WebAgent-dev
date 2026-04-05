/**
 * UserAssistanceModal.tsx
 *
 * Fixed overlay shown when the agent is stuck in a loop and auto-replan
 * has already been attempted twice without success.
 *
 * Path A escalation — agent is still paused and waiting for guidance.
 */

import React, { useState } from 'react'
import { AlertOctagon, X } from 'lucide-react'
import { useReplanStore } from '../store/replan.store'

export function UserAssistanceModal(): React.JSX.Element | null {
  const {
    needsUserAssistance,
    userAssistanceLoopReport,
    replanAttemptCount,
    currentTask,
    setNeedsUserAssistance,
    resetReplanAttemptCount,
    reset,
  } = useReplanStore()

  const [guidance, setGuidance] = useState('')
  const [submitting, setSubmitting] = useState(false)

  if (!needsUserAssistance) return null

  async function handleSubmit() {
    if (!guidance.trim() || submitting) return
    setSubmitting(true)
    const context = `Task: ${currentTask}\nLoop: ${userAssistanceLoopReport?.loopType ?? 'unknown'}\nGuidance: ${guidance}`
    try {
      try {
        await (window as any).api.replanLearnFromFailure({ guidance, context })
      } catch { /* best-effort */ }
      await (window as any).api.sendUserMessage(
        `User guidance: ${guidance}\n\nPlease try a completely different approach.`
      )
      await (window as any).api.resumeBrowserTask()
    } catch (err) {
      console.error('[UserAssistanceModal] submit error:', err)
    } finally {
      setTimeout(() => {
        setNeedsUserAssistance(false)
        resetReplanAttemptCount()
        setGuidance('')
        setSubmitting(false)
      }, 1200)
    }
  }

  async function handleCancelTask() {
    await (window as any).api.cancelBrowserTask().catch(() => {})
    reset()
    setGuidance('')
  }

  async function handleResumeWithout() {
    await (window as any).api.resumeBrowserTask().catch(() => {})
    setNeedsUserAssistance(false)
    resetReplanAttemptCount()
    setGuidance('')
  }

  const loopBadgeColor =
    userAssistanceLoopReport?.loopType === 'action_repeat' ? 'bg-orange-500/20 text-orange-300' :
    userAssistanceLoopReport?.loopType === 'url_cycle' ? 'bg-purple-500/20 text-purple-300' :
    'bg-red-500/20 text-red-300'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div
        className="relative w-full max-w-md mx-4 rounded-xl border border-red-500/30 bg-zinc-950 shadow-2xl"
        style={{ animation: 'fade-in 0.18s ease-out' }}
      >
        {/* Header */}
        <div className="flex items-start gap-3 px-5 pt-5 pb-3">
          <AlertOctagon className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-text-primary">Agent Needs Your Help</p>
            <p className="text-xs text-text-tertiary mt-0.5">
              Auto-replan tried {replanAttemptCount} time{replanAttemptCount !== 1 ? 's' : ''} and the agent is still stuck.
            </p>
          </div>
          <button
            onClick={handleResumeWithout}
            className="p-1 rounded text-text-tertiary hover:text-text-secondary transition-colors flex-shrink-0 no-drag-region"
            title="Close without sending guidance"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Loop detail strip */}
        {userAssistanceLoopReport && (
          <div className="mx-5 mb-3 flex items-center gap-2 px-3 py-2 rounded-lg bg-bg-tertiary border border-border-default">
            <span className={`px-2 py-0.5 rounded-full text-xxs font-semibold ${loopBadgeColor}`}>
              {userAssistanceLoopReport.loopType.replace(/_/g, ' ')}
            </span>
            <span className="text-xxs text-text-tertiary">
              {Math.round((userAssistanceLoopReport.confidence ?? 0) * 100)}% confidence
            </span>
            {userAssistanceLoopReport.suggestedRecovery && (
              <span className="text-xxs text-text-secondary truncate flex-1">
                · {userAssistanceLoopReport.suggestedRecovery}
              </span>
            )}
          </div>
        )}

        {/* Guidance textarea */}
        <div className="px-5 pb-3">
          <label className="block text-xxs font-semibold text-text-tertiary uppercase tracking-wide mb-1.5">
            Your guidance
          </label>
          <textarea
            rows={4}
            value={guidance}
            onChange={e => setGuidance(e.target.value)}
            placeholder="e.g. Try the search bar at the top instead of the navigation menu. The login button is in the top-right corner."
            className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan focus:ring-1 focus:ring-accent-cyan/30 transition-colors resize-none no-drag-region"
          />
        </div>

        {/* Buttons */}
        <div className="flex gap-2 px-5 pb-5">
          <button
            onClick={handleCancelTask}
            className="px-3 py-2 rounded-lg bg-bg-tertiary border border-border-default text-text-tertiary text-xs font-medium hover:border-red-500/40 hover:text-red-400 transition-colors no-drag-region"
          >
            Cancel task
          </button>
          <button
            onClick={handleResumeWithout}
            className="px-3 py-2 rounded-lg bg-bg-tertiary border border-border-default text-text-secondary text-xs font-medium hover:border-border-default hover:text-text-primary transition-colors no-drag-region"
          >
            Resume without guidance
          </button>
          <button
            onClick={handleSubmit}
            disabled={!guidance.trim() || submitting}
            className="flex-1 px-3 py-2 rounded-lg bg-accent-cyan hover:bg-cyan-300 disabled:opacity-40 disabled:cursor-not-allowed text-bg-primary text-xs font-semibold transition-colors no-drag-region"
          >
            {submitting ? 'Sending…' : 'Send guidance & resume'}
          </button>
        </div>
      </div>
    </div>
  )
}
