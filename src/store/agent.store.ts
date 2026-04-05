import { create } from 'zustand'
import type { AgentConfig, AgentRun, BrowserStep, ExecutionPlan, TaskMemory } from '../types/global'

interface AgentState {
  agents: AgentConfig[]
  selectedAgentId: string | null
  loading: boolean
  // Run/streaming state
  runs: AgentRun[]
  isRunning: boolean
  streamingOutput: string
  currentRunId: string | null
  // Visual agent state
  steps: BrowserStep[]
  screenshots: string[]
  currentScreenshot: string
  currentUrl: string
  currentPlan: ExecutionPlan | null
  taskMemory: TaskMemory | null
  humanNeeded: { reason: string } | null
  isPaused: boolean
  // Queue state (#6, #22)
  taskQueue: string[]
  // Token budget state (#9)
  liveTokens: { tokensIn: number; tokensOut: number }
  // Breakpoints (#19)
  breakpoints: number[]
  // Agent actions
  setAgents: (agents: AgentConfig[]) => void
  setSelectedAgentId: (id: string | null) => void
  setLoading: (loading: boolean) => void
  addAgent: (agent: AgentConfig) => void
  updateAgent: (id: string, updates: Partial<AgentConfig>) => void
  removeAgent: (id: string) => void
  // Run actions
  setRuns: (runs: AgentRun[]) => void
  setIsRunning: (running: boolean) => void
  appendStreamChunk: (text: string) => void
  clearStream: () => void
  setCurrentRunId: (id: string | null) => void
  addRun: (run: AgentRun) => void
  updateRun: (id: string, updates: Partial<AgentRun>) => void
  removeRun: (id: string) => void
  // Visual agent actions
  addStep: (step: BrowserStep) => void
  clearSteps: () => void
  addScreenshot: (s: string) => void
  setCurrentScreenshot: (s: string) => void
  setCurrentUrl: (url: string) => void
  setCurrentPlan: (plan: ExecutionPlan | null) => void
  setTaskMemory: (memory: TaskMemory | null) => void
  setHumanNeeded: (payload: { reason: string } | null) => void
  setIsPaused: (v: boolean) => void
  // Queue actions
  enqueueTask: (t: string) => void
  dequeueTask: () => string | undefined
  clearQueue: () => void
  // Token actions
  addLiveTokens: (tokensIn: number, tokensOut: number) => void
  resetLiveTokens: () => void
  // Breakpoint actions
  toggleBreakpoint: (idx: number) => void
  clearBreakpoints: () => void
}

export const useAgentStore = create<AgentState>((set, get) => ({
  agents: [],
  selectedAgentId: null,
  loading: false,
  runs: [],
  isRunning: false,
  streamingOutput: '',
  currentRunId: null,
  steps: [],
  screenshots: [],
  currentScreenshot: '',
  currentUrl: '',
  currentPlan: null,
  taskMemory: null,
  humanNeeded: null,
  isPaused: false,
  taskQueue: [],
  liveTokens: { tokensIn: 0, tokensOut: 0 },
  breakpoints: [],
  setAgents: (agents) => set({ agents }),
  setSelectedAgentId: (id) => set({ selectedAgentId: id }),
  setLoading: (loading) => set({ loading }),
  addAgent: (agent) => set((s) => ({ agents: [agent, ...s.agents] })),
  updateAgent: (id, updates) =>
    set((s) => ({
      agents: s.agents.map((a) => (a.id === id ? { ...a, ...updates } : a))
    })),
  removeAgent: (id) =>
    set((s) => ({ agents: s.agents.filter((a) => a.id !== id) })),
  setRuns: (runs) => set({ runs }),
  setIsRunning: (isRunning) => set({ isRunning }),
  appendStreamChunk: (text) => set((s) => ({ streamingOutput: s.streamingOutput + text })),
  clearStream: () => set({ streamingOutput: '' }),
  setCurrentRunId: (currentRunId) => set({ currentRunId }),
  addRun: (run) => set((s) => ({ runs: [run, ...s.runs] })),
  updateRun: (id, updates) =>
    set((s) => ({
      runs: s.runs.map((r) => (r.id === id ? { ...r, ...updates } : r))
    })),
  removeRun: (id) =>
    set((s) => ({ runs: s.runs.filter((r) => r.id !== id) })),
  addStep: (step) => set((s) => {
    if (step.type === 'thinking_delta') {
      const last = s.steps[s.steps.length - 1]
      if (last?.type === 'thinking_delta') {
        const updated = [...s.steps]
        updated[updated.length - 1] = { ...last, data: (last.data as string) + (step.data as string) }
        return { steps: updated }
      }
    }
    return { steps: [...s.steps, step] }
  }),
  clearSteps: () => set({ steps: [], screenshots: [], currentPlan: null, taskMemory: null, humanNeeded: null, isPaused: false, liveTokens: { tokensIn: 0, tokensOut: 0 }, currentUrl: '', currentScreenshot: '', streamingOutput: '' }),
  addScreenshot: (s) => set((state) => ({
    screenshots: [...state.screenshots, s].slice(-50)
  })),
  setCurrentScreenshot: (currentScreenshot) => set({ currentScreenshot }),
  setCurrentUrl: (currentUrl) => set({ currentUrl }),
  setCurrentPlan: (currentPlan) => set({ currentPlan }),
  setTaskMemory: (taskMemory) => set({ taskMemory }),
  setHumanNeeded: (humanNeeded) => set({ humanNeeded }),
  setIsPaused: (isPaused) => set({ isPaused }),
  enqueueTask: (t) => set((s) => ({ taskQueue: [...s.taskQueue, t] })),
  dequeueTask: () => {
    const { taskQueue } = get()
    if (taskQueue.length === 0) return undefined
    const [first, ...rest] = taskQueue
    set({ taskQueue: rest })
    return first
  },
  clearQueue: () => set({ taskQueue: [] }),
  addLiveTokens: (tokensIn, tokensOut) => set((s) => ({
    liveTokens: { tokensIn: s.liveTokens.tokensIn + tokensIn, tokensOut: s.liveTokens.tokensOut + tokensOut }
  })),
  resetLiveTokens: () => set({ liveTokens: { tokensIn: 0, tokensOut: 0 } }),
  toggleBreakpoint: (idx) => set((s) => ({
    breakpoints: s.breakpoints.includes(idx)
      ? s.breakpoints.filter(b => b !== idx)
      : [...s.breakpoints, idx]
  })),
  clearBreakpoints: () => set({ breakpoints: [] }),
}))
