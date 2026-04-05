/**
 * replan.store.ts
 *
 * Zustand store for the Refresh & Replan system state.
 * Tracks loop detection reports, replan lifecycle status,
 * banner visibility, and history entries.
 *
 * New file — does not touch any existing store.
 */

import { create } from 'zustand'
import type { LoopReport, LoopSeverity } from '../services/loopDetector'

export type ReplanStatus = 'idle' | 'running' | 'complete' | 'error'

export interface ReplanHistoryEntry {
  id: string
  timestamp: string
  taskDescription: string
  triggerType: 'user' | 'auto'
  loopType: string
  rootCause: string
  outcome: 'success' | 'failure' | 'unknown'
  url: string
}

interface ReplanState {
  // Loop detection
  loopReport: LoopReport | null
  loopSeverity: LoopSeverity | null
  bannerDismissed: boolean

  // Replan lifecycle
  replanStatus: ReplanStatus
  replanStatusMessage: string

  // Current task (set when agent starts, used for replan context)
  currentTask: string

  // History
  history: ReplanHistoryEntry[]

  // Escalation
  replanAttemptCount: number
  needsUserAssistance: boolean
  userAssistanceReason: string
  userAssistanceLoopReport: LoopReport | null

  // Actions
  setLoopReport: (report: LoopReport | null) => void
  setLoopSeverity: (sev: LoopSeverity | null) => void
  dismissBanner: () => void
  resetBanner: () => void
  setReplanStatus: (status: ReplanStatus) => void
  setReplanStatusMessage: (msg: string) => void
  setCurrentTask: (task: string) => void
  setHistory: (entries: ReplanHistoryEntry[]) => void
  addHistoryEntry: (entry: ReplanHistoryEntry) => void
  incrementReplanAttempt: () => void
  resetReplanAttemptCount: () => void
  setNeedsUserAssistance: (active: boolean, reason?: string, report?: LoopReport | null) => void
  reset: () => void
}

export const useReplanStore = create<ReplanState>((set) => ({
  loopReport: null,
  loopSeverity: null,
  bannerDismissed: false,
  replanStatus: 'idle',
  replanStatusMessage: '',
  currentTask: '',
  history: [],
  replanAttemptCount: 0,
  needsUserAssistance: false,
  userAssistanceReason: '',
  userAssistanceLoopReport: null,

  setLoopReport: (report) => set({ loopReport: report }),
  setLoopSeverity: (sev) => set({ loopSeverity: sev }),
  dismissBanner: () => set({ bannerDismissed: true }),
  resetBanner: () => set({ bannerDismissed: false, loopReport: null, loopSeverity: null }),
  setReplanStatus: (status) => set({ replanStatus: status }),
  setReplanStatusMessage: (msg) => set({ replanStatusMessage: msg }),
  setCurrentTask: (task) => set({ currentTask: task }),
  setHistory: (entries) => set({ history: entries }),
  addHistoryEntry: (entry) => set((s) => ({ history: [entry, ...s.history] })),
  incrementReplanAttempt: () => set((s) => ({ replanAttemptCount: s.replanAttemptCount + 1 })),
  resetReplanAttemptCount: () => set({ replanAttemptCount: 0 }),
  setNeedsUserAssistance: (active, reason = '', report = null) =>
    set({ needsUserAssistance: active, userAssistanceReason: reason, userAssistanceLoopReport: report }),
  reset: () => set({
    loopReport: null,
    loopSeverity: null,
    bannerDismissed: false,
    replanStatus: 'idle',
    replanStatusMessage: '',
    currentTask: '',
    history: [],
    replanAttemptCount: 0,
    needsUserAssistance: false,
    userAssistanceReason: '',
    userAssistanceLoopReport: null,
  }),
}))
