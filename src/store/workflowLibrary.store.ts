import { create } from 'zustand'
import type { WorkflowRecording, SimilarWorkflowMatch, ReplayResult } from '../../electron/services/workflowSchema'

interface WorkflowLibraryState {
  library: WorkflowRecording[]
  isRecording: boolean
  activeRunId: string | null
  similarWorkflows: SimilarWorkflowMatch[]
  replayResult: ReplayResult | null

  refreshLibrary: () => Promise<void>
  setIsRecording: (v: boolean) => void
  setActiveRunId: (id: string | null) => void
  setSimilarWorkflows: (matches: SimilarWorkflowMatch[]) => void
  setReplayResult: (r: ReplayResult | null) => void
  deleteWorkflow: (id: string) => Promise<void>
  replayWorkflow: (id: string) => Promise<ReplayResult>
}

export const useWorkflowLibraryStore = create<WorkflowLibraryState>((set) => ({
  library: [],
  isRecording: false,
  activeRunId: null,
  similarWorkflows: [],
  replayResult: null,

  refreshLibrary: async () => {
    try {
      const lib = await (window as any).api.workflowGetLibrary()
      set({ library: lib || [] })
    } catch (err) {
      console.error('[workflowLibrary] refreshLibrary error:', err)
    }
  },

  setIsRecording: (v) => set({ isRecording: v }),
  setActiveRunId: (id) => set({ activeRunId: id }),
  setSimilarWorkflows: (matches) => set({ similarWorkflows: matches }),
  setReplayResult: (r) => set({ replayResult: r }),

  deleteWorkflow: async (id) => {
    await (window as any).api.workflowDeleteRecording(id)
    set((s) => ({ library: s.library.filter(w => w.id !== id) }))
  },

  replayWorkflow: async (id) => {
    const result: ReplayResult = await (window as any).api.workflowReplay(id)
    set({ replayResult: result })
    return result
  },
}))
