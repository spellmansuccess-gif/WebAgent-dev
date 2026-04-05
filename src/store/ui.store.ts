import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type Section = 'home' | 'agent' | 'desktopagent' | 'workflows' | 'org' | 'teams' | 'people' | 'courses' | 'projects' | 'todo' | 'calendar' | 'portfolio' | 'finance' | 'settings' | 'codeguard' | 'pulse' | 'assistant'

interface UIState {
  currentSection: Section
  setCurrentSection: (section: Section) => void
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      currentSection: 'home',
      setCurrentSection: (section) => set({ currentSection: section })
    }),
    { name: 'webagent-ui-state' }
  )
)
