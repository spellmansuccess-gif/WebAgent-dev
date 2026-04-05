import { create } from 'zustand'
import type { Course } from '../types/global'

interface CoursesState {
  courses: Course[]
  loading: boolean
  setCourses: (courses: Course[]) => void
  setLoading: (loading: boolean) => void
  addCourse: (course: Course) => void
  updateCourse: (id: string, updates: Partial<Course>) => void
  removeCourse: (id: string) => void
}

export const useCoursesStore = create<CoursesState>((set) => ({
  courses: [],
  loading: false,
  setCourses: (courses) => set({ courses }),
  setLoading: (loading) => set({ loading }),
  addCourse: (course) => set((s) => ({ courses: [...s.courses, course] })),
  updateCourse: (id, updates) =>
    set((s) => ({
      courses: s.courses.map((c) => (c.id === id ? { ...c, ...updates } : c))
    })),
  removeCourse: (id) =>
    set((s) => ({ courses: s.courses.filter((c) => c.id !== id) }))
}))
