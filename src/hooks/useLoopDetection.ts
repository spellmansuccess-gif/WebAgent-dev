/**
 * useLoopDetection.ts
 *
 * React hook that wires the loop detection engine into the live agent step stream.
 * Mount this once in GlobalReplanOverlay. It runs for the lifetime of the app,
 * listening to agent:step events and updating the replan store when loops are found.
 *
 * New file — does not modify useSubAgentListeners or useWorkflowListeners.
 */

import { useEffect, useRef } from 'react'
import { useAgentStore } from '../store/agent.store'
import { useReplanStore } from '../store/replan.store'
import {
  tracker,
  detectLoop,
  getLoopSeverity,
  computeScreenshotHash,
  loopEvents,
  type ActionEntry,
} from '../services/loopDetector'

// Module-level guard: ensures listeners are registered exactly once even if the
// component mounts more than once (e.g., during HMR). The preload contextBridge
// does not expose ipcRenderer.removeListener, so we guard at the module level.
let _loopListenersRegistered = false

// Step types that represent replayable/observable actions for loop detection
const OBSERVABLE_ACTIONS = new Set([
  'navigate', 'click', 'left_click', 'right_click', 'double_click',
  'type', 'fill', 'select', 'scroll', 'key', 'press_key',
  'hover', 'upload',
])

/**
 * Listens to agent:step events and feeds them into the ActionHistoryTracker.
 * Runs detectLoop() after every 3 actions and updates the replan store.
 * When a loop of severity 'moderate' or higher is detected, the banner will show.
 *
 * Uses refs for isRunning/replanStatus so the IPC listener is registered
 * EXACTLY ONCE — avoiding the listener-accumulation bug that would arise
 * from re-registering on every re-render.
 *
 * @param isRunning - Whether the browser agent is currently executing
 */
export function useLoopDetection(isRunning: boolean): void {
  const lastScreenshotRef = useRef<string>('')

  // Keep refs in sync so the stable listener closure can read current values
  const isRunningRef = useRef(isRunning)
  const replanStatusRef = useRef<string>('idle')
  const replanAttemptCountRef = useRef(0)

  useEffect(() => { isRunningRef.current = isRunning }, [isRunning])

  const { replanStatus, replanAttemptCount } = useReplanStore()
  useEffect(() => { replanStatusRef.current = replanStatus }, [replanStatus])
  useEffect(() => { replanAttemptCountRef.current = replanAttemptCount }, [replanAttemptCount])

  // Reset tracker when a new run begins
  useEffect(() => {
    if (isRunning) {
      tracker.clear()
      useReplanStore.getState().reset()
      lastScreenshotRef.current = ''
    }
  }, [isRunning])

  // Register the IPC listener and loopEvents listener ONCE — never re-registers
  useEffect(() => {
    const api = (window as any).api

    function handleStep(step: { runId: string; type: string; data: unknown }) {
      // Read current values from refs (no stale closure)
      if (!isRunningRef.current || replanStatusRef.current === 'running') return

      const data = (step.data || {}) as Record<string, unknown>

      // Update screenshot hash reference whenever a screenshot arrives
      if (step.type === 'screenshot' || step.type === 'take_desktop_screenshot') {
        const screenshotData = (data.screenshot as string) || (data.data as string) || ''
        if (screenshotData) lastScreenshotRef.current = computeScreenshotHash(screenshotData)
      }

      // Only track observable action steps
      if (!OBSERVABLE_ACTIONS.has(step.type)) return

      const isFailure =
        (data.error !== undefined) ||
        (data.result as string || '').toLowerCase().includes('error') ||
        (data.result as string || '').toLowerCase().includes('failed')

      const entry: ActionEntry = {
        actionType: step.type,
        selector: (data.selector as string) || (data.element as string) || undefined,
        url: useAgentStore.getState().currentUrl || '',
        resultStatus: isFailure ? 'failure' : 'success',
        errorMessage: (data.error as string) || (data.message as string) || undefined,
        timestamp: Date.now(),
        screenshotHash: lastScreenshotRef.current || undefined,
      }

      tracker.addAction(entry)

      // Run detection every 3 actions to avoid thrashing
      if (tracker.size() % 3 !== 0) return

      // detectLoop() dispatches 'loop:detected' internally — handled below
      detectLoop(tracker.getHistory())
    }

    // Loop:detected events come from loopDetector's EventTarget (dispatched by detectLoop)
    function handleLoopEvent(e: Event) {
      const report = (e as CustomEvent).detail as import('../services/loopDetector').LoopReport
      const severity = getLoopSeverity(report)
      const store = useReplanStore.getState()
      store.setLoopReport(report)
      store.setLoopSeverity(severity)

      if (severity === 'severe' && replanAttemptCountRef.current >= 2 && !store.needsUserAssistance) {
        ;(window as any).api.pauseTask().catch(() => {})
        store.setNeedsUserAssistance(true, 'loop_escalation', report)
      }
    }

    if (_loopListenersRegistered) return
    _loopListenersRegistered = true

    api.onAgentStep(handleStep)
    loopEvents.addEventListener('loop:detected', handleLoopEvent)

    // Cleanup is intentionally a no-op for the ipcRenderer listener because:
    // (a) contextBridge doesn't expose removeListener for individual handlers,
    // (b) this hook is designed to be app-lifetime (mounted once in GlobalReplanOverlay).
    // The loopEvents EventTarget cleanup is still correct to do on unmount.
    return () => {
      loopEvents.removeEventListener('loop:detected', handleLoopEvent)
      _loopListenersRegistered = false
    }
  }, []) // ← empty deps: register ONCE, use refs for current values
}
