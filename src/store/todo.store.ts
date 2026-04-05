import { create } from 'zustand'
import type { TodoTask } from '../types/global'

interface TodoState {
  tasks: TodoTask[]
  filter: 'all' | 'active' | 'completed'
  loading: boolean
  setTasks: (tasks: TodoTask[]) => void
  setFilter: (filter: TodoState['filter']) => void
  setLoading: (loading: boolean) => void
  addTask: (task: TodoTask) => void
  updateTask: (id: string, updates: Partial<TodoTask>) => void
  removeTask: (id: string) => void
  toggleTask: (id: string) => void
}

export const useTodoStore = create<TodoState>((set) => ({
  tasks: [],
  filter: 'all',
  loading: false,
  setTasks: (tasks) => set({ tasks }),
  setFilter: (filter) => set({ filter }),
  setLoading: (loading) => set({ loading }),
  addTask: (task) => set((s) => ({ tasks: [task, ...s.tasks] })),
  updateTask: (id, updates) =>
    set((s) => ({
      tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...updates } : t))
    })),
  removeTask: (id) =>
    set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) })),
  toggleTask: (id) =>
    set((s) => ({
      tasks: s.tasks.map((t) =>
        t.id === id ? { ...t, completed: t.completed ? 0 : 1 } : t
      )
    }))
}))
