/**
 * LoopWarningBanner.tsx
 *
 * Inline banner that appears when the loop detector fires.
 * - Moderate severity: yellow banner with "Replan Now" + "Dismiss"
 * - Severe severity:   red-orange pulsing banner with auto-focused Replan button
 * - Post-replan success: brief green confirmation banner
 *
 * New file — does not modify any existing component.
 * Rendered via GlobalReplanOverlay as a fixed-position overlay.
 */

import React, { useEffect, useRef } from 'react'
import { useAgentStore } from '../store/agent.store'
import { useReplanStore } from '../store/replan.store'
import { runReplanSequence } from '../services/agentReplannerClient'

// ── LoopWarningBanner ─────────────────────────────────────────────────────────

export function LoopWarningBanner() {
  const { isRunning } = useAgentStore()
  const {
    loopReport,
    loopSeverity,
    bannerDismissed,
    replanStatus,
    replanStatusMessage,
    currentTask,
    setReplanStatus,
    setReplanStatusMessage,
    dismissBanner,
    resetBanner,
  } = useReplanStore()

  const replanBtnRef = useRef<HTMLButtonElement>(null)

  // Auto-focus the Replan button when severity is severe
  useEffect(() => {
    if (loopSeverity === 'severe' && !bannerDismissed && replanBtnRef.current) {
      replanBtnRef.current.focus()
    }
  }, [loopSeverity, bannerDismissed])

  // Dismiss banner automatically when replan completes
  useEffect(() => {
    if (replanStatus === 'complete') {
      const t = setTimeout(() => resetBanner(), 3500)
      return () => clearTimeout(t)
    }
  }, [replanStatus, resetBanner])

  const shouldShow =
    isRunning &&
    !bannerDismissed &&
    loopReport?.loopDetected &&
    loopSeverity &&
    loopSeverity !== 'mild' &&
    replanStatus !== 'running'

  // ── Success Banner (shown briefly after replan) ─────────────────────────

  if (replanStatus === 'complete' && isRunning) {
    return (
      <div
        role="status"
        className="
          fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[480px] max-w-[90vw]
          flex items-center gap-3 px-4 py-3 rounded-xl
          bg-green-900/90 border border-green-500/50 shadow-2xl
          animate-in slide-in-from-top-2 duration-300
        "
      >
        <span className="text-green-400 text-lg">✅</span>
        <p className="text-green-200 text-sm font-medium flex-1">
          Replan successful — agent completed the task using a new approach.
        </p>
      </div>
    )
  }

  if (!shouldShow) return null

  const isSevere = loopSeverity === 'severe'

  // ── Moderate Banner ─────────────────────────────────────────────────────

  // ── Severe Banner ───────────────────────────────────────────────────────

  const bannerBase = `
    fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[520px] max-w-[90vw]
    flex items-start gap-3 px-4 py-3 rounded-xl shadow-2xl
    animate-in slide-in-from-top-2 duration-300
  `

  const moderateStyle = 'bg-yellow-950/95 border border-yellow-600/50'
  const severeStyle = 'bg-orange-950/95 border border-orange-500/60 animate-pulse'

  const bannerClass = bannerBase + (isSevere ? severeStyle : moderateStyle)

  async function handleReplan() {
    dismissBanner()
    setReplanStatus('running')
    try {
      await runReplanSequence(
        currentTask,
        loopReport,
        (msg) => setReplanStatusMessage(msg),
        'user'
      )
      setReplanStatus('complete')
      setReplanStatusMessage('Replanned ✓')
    } catch (err) {
      console.error('[LoopWarningBanner] replan error:', err)
      setReplanStatus('error')
      setReplanStatusMessage('Replan failed')
    }
  }

  return (
    <div role="alert" aria-live="assertive" className={bannerClass}>
      <span className={`text-xl mt-0.5 ${isSevere ? 'text-orange-400' : 'text-yellow-400'}`}>
        {isSevere ? '🔴' : '⚠️'}
      </span>

      <div className="flex-1 min-w-0">
        <p className={`text-sm font-semibold ${isSevere ? 'text-orange-200' : 'text-yellow-200'}`}>
          {isSevere
            ? 'Agent is stuck in a loop. Press Replan to stop and restart with a fresh approach.'
            : 'Agent may be stuck — detected repeated failed actions. Press Replan if no progress is made.'}
        </p>
        {loopReport && (
          <p className={`text-xs mt-0.5 ${isSevere ? 'text-orange-400/80' : 'text-yellow-400/80'}`}>
            {loopReport.loopType?.replace('_', ' ')} detected · {loopReport.confidence}% confidence
            {loopReport.suggestedRecovery && ` · ${loopReport.suggestedRecovery}`}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          ref={replanBtnRef}
          onClick={handleReplan}
          className={`
            px-3 py-1.5 rounded-lg text-xs font-bold transition-colors
            ${isSevere
              ? 'bg-orange-500 hover:bg-orange-400 text-white focus:ring-2 focus:ring-orange-300'
              : 'bg-yellow-500 hover:bg-yellow-400 text-zinc-900 focus:ring-2 focus:ring-yellow-300'
            }
          `}
        >
          Replan Now
        </button>
        <button
          onClick={dismissBanner}
          className="px-2.5 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-zinc-200 hover:bg-zinc-700/50 transition-colors"
          aria-label="Dismiss warning"
        >
          Dismiss
        </button>
      </div>
    </div>
  )
}
