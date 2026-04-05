import { create } from 'zustand'
import type { PulseFinding, PulseCheck, PulseCreditStats } from '../types/global'

type FindingFilter = 'all' | 'new' | 'applied' | 'dismissed' | 'github' | 'npm' | 'ai_research' | 'git_regression'
type PulseTab = 'feed' | 'credits'

interface PulseState {
  findings: PulseFinding[]
  checks: PulseCheck[]
  loading: boolean
  activeFilter: FindingFilter
  selectedFindingId: string | null
  checkInProgress: boolean
  checkError: string | null
  creditStats: PulseCreditStats | null
  creditsLoading: boolean
  activeTab: PulseTab
  unreadCount: number

  setFindings: (findings: PulseFinding[]) => void
  updateFinding: (id: string, updates: Partial<PulseFinding>) => void
  removeFinding: (id: string) => void
  setChecks: (checks: PulseCheck[]) => void
  addCheck: (check: PulseCheck) => void
  updateCheck: (id: string, updates: Partial<PulseCheck>) => void
  setLoading: (loading: boolean) => void
  setActiveFilter: (filter: FindingFilter) => void
  setSelectedFindingId: (id: string | null) => void
  setCheckInProgress: (p: boolean) => void
  setCheckError: (e: string | null) => void
  setCreditStats: (stats: PulseCreditStats) => void
  setCreditsLoading: (l: boolean) => void
  setActiveTab: (tab: PulseTab) => void
  setUnreadCount: (count: number) => void
}

export const usePulseStore = create<PulseState>()((set) => ({
  findings: [],
  checks: [],
  loading: false,
  activeFilter: 'all',
  selectedFindingId: null,
  checkInProgress: false,
  checkError: null,
  creditStats: null,
  creditsLoading: false,
  activeTab: 'feed',
  unreadCount: 0,

  setFindings: (findings) => set({ findings }),
  updateFinding: (id, updates) => set((s) => ({
    findings: s.findings.map(f => f.id === id ? { ...f, ...updates } : f),
  })),
  removeFinding: (id) => set((s) => ({
    findings: s.findings.filter(f => f.id !== id),
    selectedFindingId: s.selectedFindingId === id ? null : s.selectedFindingId,
  })),
  setChecks: (checks) => set({ checks }),
  addCheck: (check) => set((s) => ({ checks: [check, ...s.checks] })),
  updateCheck: (id, updates) => set((s) => ({
    checks: s.checks.map(c => c.id === id ? { ...c, ...updates } : c),
  })),
  setLoading: (loading) => set({ loading }),
  setActiveFilter: (activeFilter) => set({ activeFilter }),
  setSelectedFindingId: (selectedFindingId) => set({ selectedFindingId }),
  setCheckInProgress: (checkInProgress) => set({ checkInProgress }),
  setCheckError: (checkError) => set({ checkError }),
  setCreditStats: (creditStats) => set({ creditStats }),
  setCreditsLoading: (creditsLoading) => set({ creditsLoading }),
  setActiveTab: (activeTab) => set({ activeTab }),
  setUnreadCount: (unreadCount) => set({ unreadCount }),
}))
