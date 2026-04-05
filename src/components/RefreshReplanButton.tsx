/**
 * RefreshReplanButton.tsx
 *
 * Circular pill button that triggers the Smart Refresh & Replan sequence.
 * Pulses yellow when a loop is detected, shows status during replan,
 * flashes green on success, and red on failure.
 *
 * New file — does not modify any existing component.
 *
 * States:
 *   idle        → subtle, unobtrusive
 *   loop-warn   → pulsing yellow glow (moderate severity)
 *   loop-severe → pulsing red-orange glow (severe severity)
 *   running     → spinner + "Replanning…" label, click disabled
 *   complete    → green flash for 2 seconds, then returns to idle
 *   error       → red + "Replan Failed" label
 */

import React, { useEffect, useRef } from 'react'
import { useAgentStore } from '../store/agent.store'
import { useReplanStore } from '../store/replan.store'
import { runReplanSequence } from '../services/agentReplannerClient'

// ── Spinner SVG ───────────────────────────────────────────────────────────────

function Spinner() {
  return (
    <svg
      className="animate-spin h-3.5 w-3.5"
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
    >
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
      />
    </svg>
  )
}

// ── ReplanIcon SVG ────────────────────────────────────────────────────────────

function ReplanIcon({ className = 'h-3.5 w-3.5' }: { className?: string }) {
  return (
    <svg
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M4 4v5h.582M20 20v-5h-.581M5.635 15A9 9 0 104.582 9H4"
      />
    </svg>
  )
}

// ── RefreshReplanButton ───────────────────────────────────────────────────────

interface Props {
  /** The task the user originally entered. Passed into the replan context. */
  task?: string
}

export function RefreshReplanButton({ task = '' }: Props) {
  const { isRunning } = useAgentStore()
  const {
    loopSeverity,
    loopReport,
    replanStatus,
    replanStatusMessage,
    setReplanStatus,
    setReplanStatusMessage,
    resetBanner,
    currentTask,
  } = useReplanStore()

  const completeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Auto-reset from 'complete' back to 'idle' after 2 seconds
  useEffect(() => {
    if (replanStatus === 'complete') {
      completeTimerRef.current = setTimeout(() => {
        setReplanStatus('idle')
        setReplanStatusMessage('')
      }, 2000)
    }
    return () => {
      if (completeTimerRef.current) clearTimeout(completeTimerRef.current)
    }
  }, [replanStatus])

  // Don't render at all when agent is not running
  if (!isRunning) return null

  const isDisabled = replanStatus === 'running' || replanStatus === 'complete'
  const effectiveTask = task || currentTask

  async function handleClick() {
    if (isDisabled) return
    setReplanStatus('running')
    try {
      await runReplanSequence(
        effectiveTask,
        loopReport,
        (msg) => setReplanStatusMessage(msg),
        'user'
      )
      setReplanStatus('complete')
      setReplanStatusMessage('Replanned ✓')
      resetBanner()
    } catch (err) {
      console.error('[RefreshReplanButton] replan error:', err)
      setReplanStatus('error')
      setReplanStatusMessage('Replan Failed')
    }
  }

  // ── Compute visual state ──────────────────────────────────────────────────

  const isLoopWarn = replanStatus === 'idle' && loopSeverity === 'moderate'
  const isLoopSevere = replanStatus === 'idle' && loopSeverity === 'severe'
  const isRunningState = replanStatus === 'running'
  const isComplete = replanStatus === 'complete'
  const isError = replanStatus === 'error'

  let label: string
  let ariaLabel: string
  if (isRunningState) {
    label = replanStatusMessage || 'Replanning…'
    ariaLabel = label
  } else if (isComplete) {
    label = 'Replanned ✓'
    ariaLabel = 'Replan complete'
  } else if (isError) {
    label = replanStatusMessage || 'Replan Failed'
    ariaLabel = 'Replan failed — click to retry'
  } else {
    label = 'Replan'
    ariaLabel = 'Press if agent is stuck in a loop. Agent will stop, read the current page, and build a completely new plan.'
  }

  const baseClass =
    'group relative flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold ' +
    'border transition-all duration-200 select-none cursor-pointer outline-none focus:ring-2 focus:ring-offset-1 focus:ring-offset-zinc-950 '

  let stateClass: string
  if (isRunningState) {
    stateClass =
      'bg-zinc-800 border-zinc-600 text-zinc-300 cursor-not-allowed opacity-80'
  } else if (isComplete) {
    stateClass =
      'bg-green-600/20 border-green-500/50 text-green-400 cursor-default'
  } else if (isError) {
    stateClass =
      'bg-red-600/20 border-red-500/50 text-red-400 hover:bg-red-600/30 focus:ring-red-500'
  } else if (isLoopSevere) {
    stateClass =
      'bg-orange-500/15 border-orange-400/60 text-orange-300 hover:bg-orange-500/25 ' +
      'animate-pulse shadow-[0_0_12px_2px_rgba(251,146,60,0.35)] focus:ring-orange-400'
  } else if (isLoopWarn) {
    stateClass =
      'bg-yellow-500/15 border-yellow-400/60 text-yellow-300 hover:bg-yellow-500/25 ' +
      'animate-pulse shadow-[0_0_10px_2px_rgba(234,179,8,0.30)] focus:ring-yellow-400'
  } else {
    stateClass =
      'bg-zinc-800/60 border-zinc-700/50 text-zinc-400 hover:bg-zinc-700/70 hover:text-zinc-200 hover:border-zinc-600 focus:ring-zinc-500'
  }

  return (
    <div className="relative inline-flex items-center">
      <button
        onClick={handleClick}
        disabled={isDisabled}
        aria-label={ariaLabel}
        title={ariaLabel}
        className={baseClass + stateClass}
      >
        {isRunningState ? <Spinner /> : <ReplanIcon />}
        <span>{label}</span>
      </button>

      {/* Tooltip — only shown in idle/loop states on hover */}
      {!isRunningState && !isComplete && !isError && (
        <div
          className="
            pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2
            w-56 rounded-lg bg-zinc-800 border border-zinc-700 px-3 py-2
            text-xs text-zinc-300 leading-snug shadow-xl
            opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-50
          "
        >
          Press if agent is stuck in a loop. Agent will stop, read the current page, and build a completely new plan.
          <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-zinc-700" />
        </div>
      )}
    </div>
  )
}
