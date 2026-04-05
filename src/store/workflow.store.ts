import { create } from 'zustand'
import type { Workflow, WorkflowStep, WorkflowRun, WorkflowStepRun } from '../types/global'

interface WorkflowState {
  workflows: Workflow[]
  selectedWorkflowId: string | null
  steps: WorkflowStep[]
  runs: WorkflowRun[]
  activeRun: WorkflowRun | null
  activeStepRuns: WorkflowStepRun[]
  isRunning: boolean

  setWorkflows: (workflows: Workflow[]) => void
  addWorkflow: (workflow: Workflow) => void
  updateWorkflowInList: (id: string, updates: Partial<Workflow>) => void
  removeWorkflow: (id: string) => void
  setSelectedWorkflowId: (id: string | null) => void
  setSteps: (steps: WorkflowStep[]) => void
  addStep: (step: WorkflowStep) => void
  updateStepInList: (id: string, updates: Partial<WorkflowStep>) => void
  removeStep: (id: string) => void
  setRuns: (runs: WorkflowRun[]) => void
  setActiveRun: (run: WorkflowRun | null) => void
  setActiveStepRuns: (stepRuns: WorkflowStepRun[]) => void
  setIsRunning: (running: boolean) => void
  updateStepRunStatus: (stepId: string, status: string, output?: Record<string, unknown>) => void
}

export const useWorkflowStore = create<WorkflowState>((set) => ({
  workflows: [],
  selectedWorkflowId: null,
  steps: [],
  runs: [],
  activeRun: null,
  activeStepRuns: [],
  isRunning: false,

  setWorkflows: (workflows) => set({ workflows }),
  addWorkflow: (workflow) => set((s) => ({ workflows: [workflow, ...s.workflows] })),
  updateWorkflowInList: (id, updates) =>
    set((s) => ({
      workflows: s.workflows.map((w) => (w.id === id ? { ...w, ...updates } : w))
    })),
  removeWorkflow: (id) =>
    set((s) => ({ workflows: s.workflows.filter((w) => w.id !== id) })),
  setSelectedWorkflowId: (id) => set({ selectedWorkflowId: id }),
  setSteps: (steps) => set({ steps }),
  addStep: (step) => set((s) => ({ steps: [...s.steps, step] })),
  updateStepInList: (id, updates) =>
    set((s) => ({
      steps: s.steps.map((st) => (st.id === id ? { ...st, ...updates } : st))
    })),
  removeStep: (id) =>
    set((s) => ({ steps: s.steps.filter((st) => st.id !== id) })),
  setRuns: (runs) => set({ runs }),
  setActiveRun: (run) => set({ activeRun: run }),
  setActiveStepRuns: (stepRuns) => set({ activeStepRuns: stepRuns }),
  setIsRunning: (running) => set({ isRunning: running }),
  updateStepRunStatus: (stepId, status, output) =>
    set((s) => ({
      activeStepRuns: s.activeStepRuns.map((sr) =>
        sr.step_id === stepId
          ? { ...sr, status: status as WorkflowStepRun['status'], output: output ? JSON.stringify(output) : sr.output }
          : sr
      )
    }))
}))
