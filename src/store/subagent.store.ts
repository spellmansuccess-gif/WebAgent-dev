/**
 * subagent.store.ts
 *
 * Zustand store for all sub-agent and background-search state visible in the
 * renderer.  Populated by useSubAgentListeners() which intercepts
 * 'subagent:*' and 'search:*' event types from the existing onAgentStep
 * subscription.
 *
 * Usage:
 *   const { subAgents, searches } = useSubAgentStore()
 */

import { create } from 'zustand'

// ── Types ──────────────────────────────────────────────────────────────────

export interface SubAgentRecord {
  subRunId: string
  parentRunId: string
  role: string
  task: string
  status: 'running' | 'complete' | 'error' | 'dismissed'
  result?: string
  error?: string
  recovery?: string
  progress: number
  currentStep: string
  steps: Array<{ type: string; data: unknown; timestamp: string }>
  spawnedAt: string
  completedAt?: string
  latencyMs?: number
  screenshot?: string
}

export interface SearchRecord {
  searchId: string
  parentRunId?: string
  query: string
  status: 'running' | 'complete' | 'error'
  summary?: string
  sources?: string[]
  startedAt: string
  completedAt?: string
}

export interface OrchestratorRecord {
  planId: string
  parentRunId: string
  task: string
  stages: number
  steps: Array<{
    id: string
    type: string
    role?: string
    task: string
    parallel: boolean
    status?: string
  }>
  currentStage: number
  status: 'running' | 'complete' | 'error'
  summary?: string
  stepsCompleted: number
  stepsFailed: number
}

interface SubAgentState {
  /** Sub-agents keyed by parentRunId */
  subAgentsByRun: Record<string, SubAgentRecord[]>
  /** Background searches keyed by parentRunId (or 'global') */
  searchesByRun: Record<string, SearchRecord[]>
  /** Orchestrator plans keyed by planId */
  orchestratorPlans: Record<string, OrchestratorRecord>

  // ── Actions ─────────────────────────────────────────────────────────
  recordSpawn: (data: {
    parentRunId: string; subRunId: string; role: string
    task: string; spawnedAt: string
  }) => void

  recordProgress: (data: {
    parentRunId: string; subRunId: string; role: string
    progress: number; currentStep: string
  }) => void

  recordStep: (data: {
    parentRunId: string; subRunId: string; stepType: string; stepData: unknown
  }) => void

  recordComplete: (data: {
    parentRunId: string; subRunId: string; role: string
    result: string; latencyMs: number; screenshot?: string
  }) => void

  recordError: (data: {
    parentRunId: string; subRunId: string; role: string
    error: string; recovery: string
  }) => void

  recordDismissed: (data: { subRunId: string }) => void

  recordSearchStart: (data: {
    searchId: string; query: string; parentRunId?: string
  }) => void

  recordSearchResult: (data: {
    searchId: string; query: string; summary: string
    sources: string[]; parentRunId?: string
  }) => void

  recordSearchError: (data: {
    searchId: string; query: string; error: string; parentRunId?: string
  }) => void

  recordOrchestratorPlan: (data: {
    planId: string; task: string; stages: number
    steps: OrchestratorRecord['steps']
  }, parentRunId: string) => void

  recordOrchestratorStage: (data: {
    planId: string; stage: number; totalStages: number
  }) => void

  recordOrchestratorComplete: (data: {
    planId: string; success: boolean; summary: string
    stepsCompleted: number; stepsFailed: number
  }) => void

  clearForRun: (parentRunId: string) => void
}

// ── Store ──────────────────────────────────────────────────────────────────

export const useSubAgentStore = create<SubAgentState>((set) => ({
  subAgentsByRun: {},
  searchesByRun: {},
  orchestratorPlans: {},

  recordSpawn: (data) => set((state) => {
    const existing = state.subAgentsByRun[data.parentRunId] ?? []
    const record: SubAgentRecord = {
      subRunId: data.subRunId,
      parentRunId: data.parentRunId,
      role: data.role,
      task: data.task,
      status: 'running',
      progress: 0,
      currentStep: 'Starting…',
      steps: [],
      spawnedAt: data.spawnedAt,
    }
    return {
      subAgentsByRun: {
        ...state.subAgentsByRun,
        [data.parentRunId]: [...existing.filter((a) => a.subRunId !== data.subRunId), record]
      }
    }
  }),

  recordProgress: (data) => set((state) => {
    const list = state.subAgentsByRun[data.parentRunId]
    if (!list) return state
    return {
      subAgentsByRun: {
        ...state.subAgentsByRun,
        [data.parentRunId]: list.map((a) =>
          a.subRunId === data.subRunId
            ? { ...a, progress: data.progress, currentStep: data.currentStep }
            : a
        )
      }
    }
  }),

  recordStep: (data) => set((state) => {
    const list = state.subAgentsByRun[data.parentRunId]
    if (!list) return state
    return {
      subAgentsByRun: {
        ...state.subAgentsByRun,
        [data.parentRunId]: list.map((a) =>
          a.subRunId === data.subRunId
            ? {
                ...a,
                steps: [
                  ...a.steps.slice(-49),  // cap at 50 steps
                  { type: data.stepType, data: data.stepData, timestamp: new Date().toISOString() }
                ]
              }
            : a
        )
      }
    }
  }),

  recordComplete: (data) => set((state) => {
    const list = state.subAgentsByRun[data.parentRunId]
    if (!list) return state
    return {
      subAgentsByRun: {
        ...state.subAgentsByRun,
        [data.parentRunId]: list.map((a) =>
          a.subRunId === data.subRunId
            ? {
                ...a,
                status: 'complete' as const,
                result: data.result,
                progress: 100,
                currentStep: 'Complete',
                completedAt: new Date().toISOString(),
                latencyMs: data.latencyMs,
                screenshot: data.screenshot,
              }
            : a
        )
      }
    }
  }),

  recordError: (data) => set((state) => {
    const list = state.subAgentsByRun[data.parentRunId]
    if (!list) return state
    return {
      subAgentsByRun: {
        ...state.subAgentsByRun,
        [data.parentRunId]: list.map((a) =>
          a.subRunId === data.subRunId
            ? {
                ...a,
                status: 'error' as const,
                error: data.error,
                recovery: data.recovery,
                currentStep: `Error: ${data.error.slice(0, 60)}`,
                completedAt: new Date().toISOString(),
              }
            : a
        )
      }
    }
  }),

  recordDismissed: (data) => set((state) => {
    // Find which run this sub-agent belongs to
    for (const [runId, list] of Object.entries(state.subAgentsByRun)) {
      const found = list.find((a) => a.subRunId === data.subRunId)
      if (found) {
        return {
          subAgentsByRun: {
            ...state.subAgentsByRun,
            [runId]: list.map((a) =>
              a.subRunId === data.subRunId ? { ...a, status: 'dismissed' as const } : a
            )
          }
        }
      }
    }
    return state
  }),

  recordSearchStart: (data) => set((state) => {
    const key = data.parentRunId ?? 'global'
    const existing = state.searchesByRun[key] ?? []
    const record: SearchRecord = {
      searchId: data.searchId,
      parentRunId: data.parentRunId,
      query: data.query,
      status: 'running',
      startedAt: new Date().toISOString(),
    }
    return {
      searchesByRun: {
        ...state.searchesByRun,
        [key]: [...existing.filter((s) => s.searchId !== data.searchId), record]
      }
    }
  }),

  recordSearchResult: (data) => set((state) => {
    const key = data.parentRunId ?? 'global'
    const list = state.searchesByRun[key]
    if (!list) return state
    return {
      searchesByRun: {
        ...state.searchesByRun,
        [key]: list.map((s) =>
          s.searchId === data.searchId
            ? {
                ...s,
                status: 'complete' as const,
                summary: data.summary,
                sources: data.sources,
                completedAt: new Date().toISOString(),
              }
            : s
        )
      }
    }
  }),

  recordSearchError: (data) => set((state) => {
    const key = data.parentRunId ?? 'global'
    const list = state.searchesByRun[key]
    if (!list) return state
    return {
      searchesByRun: {
        ...state.searchesByRun,
        [key]: list.map((s) =>
          s.searchId === data.searchId
            ? { ...s, status: 'error' as const, summary: data.error, completedAt: new Date().toISOString() }
            : s
        )
      }
    }
  }),

  recordOrchestratorPlan: (data, parentRunId) => set((state) => ({
    orchestratorPlans: {
      ...state.orchestratorPlans,
      [data.planId]: {
        planId: data.planId,
        parentRunId,
        task: data.task,
        stages: data.stages,
        steps: data.steps,
        currentStage: 0,
        status: 'running',
        stepsCompleted: 0,
        stepsFailed: 0,
      }
    }
  })),

  recordOrchestratorStage: (data) => set((state) => {
    const plan = state.orchestratorPlans[data.planId]
    if (!plan) return state
    return {
      orchestratorPlans: {
        ...state.orchestratorPlans,
        [data.planId]: { ...plan, currentStage: data.stage }
      }
    }
  }),

  recordOrchestratorComplete: (data) => set((state) => {
    const plan = state.orchestratorPlans[data.planId]
    if (!plan) return state
    return {
      orchestratorPlans: {
        ...state.orchestratorPlans,
        [data.planId]: {
          ...plan,
          status: data.success ? 'complete' : 'error',
          summary: data.summary,
          stepsCompleted: data.stepsCompleted,
          stepsFailed: data.stepsFailed,
        }
      }
    }
  }),

  clearForRun: (parentRunId) => set((state) => {
    const { [parentRunId]: _s, ...remainingSearches } = state.searchesByRun
    const { [parentRunId]: _a, ...remainingAgents } = state.subAgentsByRun
    return { subAgentsByRun: remainingAgents, searchesByRun: remainingSearches }
  }),
}))
