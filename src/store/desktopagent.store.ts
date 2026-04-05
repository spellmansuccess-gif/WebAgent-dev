import { create } from 'zustand'
import type { AgentConfig, AgentRun, BrowserStep, ExecutionPlan } from '../types/global'

interface DesktopAgentState {
  agents: AgentConfig[]
  selectedAgentId: string | null
  isRunning: boolean
  currentRunId: string | null
  steps: BrowserStep[]
  screenshots: string[]
  currentScreenshot: string
  currentPlan: ExecutionPlan | null
  runs: AgentRun[]
  liveTokens: { tokensIn: number; tokensOut: number }
  // Agent actions
  setAgents: (agents: AgentConfig[]) => void
  setSelectedAgentId: (id: string | null) => void
  addAgent: (agent: AgentConfig) => void
  updateAgent: (id: string, updates: Partial<AgentConfig>) => void
  removeAgent: (id: string) => void
  // Run state actions
  setIsRunning: (running: boolean) => void
  setCurrentRunId: (id: string | null) => void
  setRuns: (runs: AgentRun[]) => void
  addRun: (run: AgentRun) => void
  updateRun: (id: string, updates: Partial<AgentRun>) => void
  removeRun: (id: string) => void
  // Step / screenshot actions
  addStep: (step: BrowserStep) => void
  clearSteps: () => void
  addScreenshot: (s: string) => void
  setCurrentScreenshot: (s: string) => void
  // Plan actions
  setCurrentPlan: (plan: ExecutionPlan | null) => void
  // Token actions
  addLiveTokens: (tokensIn: number, tokensOut: number) => void
  resetLiveTokens: () => void
}

export const useDesktopAgentStore = create<DesktopAgentState>((set) => ({
  agents: [],
  selectedAgentId: null,
  isRunning: false,
  currentRunId: null,
  steps: [],
  screenshots: [],
  currentScreenshot: '',
  currentPlan: null,
  runs: [],
  liveTokens: { tokensIn: 0, tokensOut: 0 },

  setAgents: (agents) => set({ agents }),
  setSelectedAgentId: (id) => set({ selectedAgentId: id }),
  addAgent: (agent) => set((s) => ({ agents: [agent, ...s.agents] })),
  updateAgent: (id, updates) =>
    set((s) => ({ agents: s.agents.map((a) => (a.id === id ? { ...a, ...updates } : a)) })),
  removeAgent: (id) =>
    set((s) => ({ agents: s.agents.filter((a) => a.id !== id) })),

  setIsRunning: (isRunning) => set({ isRunning }),
  setCurrentRunId: (currentRunId) => set({ currentRunId }),
  setRuns: (runs) => set({ runs }),
  addRun: (run) => set((s) => ({ runs: [run, ...s.runs] })),
  updateRun: (id, updates) =>
    set((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, ...updates } : r)) })),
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
  clearSteps: () => set({ steps: [], screenshots: [], currentPlan: null, liveTokens: { tokensIn: 0, tokensOut: 0 } }),
  addScreenshot: (s) => set((state) => ({ screenshots: [...state.screenshots, s].slice(-50) })),
  setCurrentScreenshot: (currentScreenshot) => set({ currentScreenshot }),

  setCurrentPlan: (currentPlan) => set({ currentPlan }),

  addLiveTokens: (tokensIn, tokensOut) =>
    set((s) => ({ liveTokens: { tokensIn: s.liveTokens.tokensIn + tokensIn, tokensOut: s.liveTokens.tokensOut + tokensOut } })),
  resetLiveTokens: () => set({ liveTokens: { tokensIn: 0, tokensOut: 0 } }),
}))
