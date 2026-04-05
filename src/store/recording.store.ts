import { create } from 'zustand'
import type { RecordedStep } from '../../electron/services/workflowSchema'

// Augment window type for recordingApi bridge
declare global {
  interface Window {
    recordingApi?: {
      startRecording: (task: string, url: string) => Promise<{ success: boolean; sessionId?: string; error?: string }>
      stopRecording: (sessionId: string) => Promise<{ success: boolean; recording?: unknown; error?: string }>
      discardRecording: (sessionId: string) => Promise<{ success: boolean; error?: string }>
      getSteps: (sessionId: string) => Promise<RecordedStep[]>
      updateSteps: (sessionId: string, steps: RecordedStep[]) => Promise<{ success: boolean }>
      saveRecording: (recording: unknown) => Promise<{ success: boolean; error?: string }>
      onStep: (cb: (step: RecordedStep) => void) => void
      offStepListener: () => void
    }
  }
}

interface RecordingState {
  isRecording: boolean
  isPaused: boolean
  sessionId: string | null
  steps: RecordedStep[]

  setIsRecording: (v: boolean) => void
  setIsPaused: (v: boolean) => void
  setSessionId: (id: string | null) => void
  addStep: (step: RecordedStep) => void
  setSteps: (steps: RecordedStep[]) => void
  reset: () => void
}

export const useRecordingStore = create<RecordingState>((set) => ({
  isRecording: false,
  isPaused: false,
  sessionId: null,
  steps: [],

  setIsRecording: (v) => set({ isRecording: v }),
  setIsPaused: (v) => set({ isPaused: v }),
  setSessionId: (id) => set({ sessionId: id }),
  addStep: (step) => set((s) => ({ steps: [...s.steps, step] })),
  setSteps: (steps) => set({ steps }),
  reset: () => set({ isRecording: false, isPaused: false, sessionId: null, steps: [] }),
}))
