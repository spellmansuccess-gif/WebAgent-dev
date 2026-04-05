import { create } from 'zustand'
import type { Project } from '../types/global'

interface ProjectsState {
  projects: Project[]
  filter: 'all' | 'active' | 'completed' | 'archived'
  loading: boolean
  setProjects: (projects: Project[]) => void
  setFilter: (filter: ProjectsState['filter']) => void
  setLoading: (loading: boolean) => void
  addProject: (project: Project) => void
  updateProject: (id: string, updates: Partial<Project>) => void
  removeProject: (id: string) => void
}

export const useProjectsStore = create<ProjectsState>((set) => ({
  projects: [],
  filter: 'all',
  loading: false,
  setProjects: (projects) => set({ projects }),
  setFilter: (filter) => set({ filter }),
  setLoading: (loading) => set({ loading }),
  addProject: (project) => set((s) => ({ projects: [...s.projects, project] })),
  updateProject: (id, updates) =>
    set((s) => ({
      projects: s.projects.map((p) => (p.id === id ? { ...p, ...updates } : p))
    })),
  removeProject: (id) =>
    set((s) => ({ projects: s.projects.filter((p) => p.id !== id) }))
}))
