/**
 * GlobalReplanOverlay.tsx
 *
 * Top-level React component that mounts the LoopWarningBanner and
 * provides the useLoopDetection hook. Rendered once in App.tsx alongside
 * the existing page layout.
 *
 * It renders NO visible DOM in its default state — it only becomes visible
 * when the agent is running and a loop is detected.
 *
 * New file — only requires two additive lines in App.tsx:
 *   import { GlobalReplanOverlay } from './components/GlobalReplanOverlay'
 *   <GlobalReplanOverlay />   (sibling to the main layout div)
 */

import React from 'react'
import { useAgentStore } from '../store/agent.store'
import { LoopWarningBanner } from './LoopWarningBanner'
import { UserAssistanceModal } from './UserAssistanceModal'
import { useLoopDetection } from '../hooks/useLoopDetection'

export function GlobalReplanOverlay() {
  const { isRunning } = useAgentStore()

  // Wire up the loop detection engine for the lifetime of this component
  useLoopDetection(isRunning)

  return (
    <>
      <LoopWarningBanner />
      <UserAssistanceModal />
    </>
  )
}
