import { create } from 'zustand'
import type { CodeGuardReview, CodeGuardScan, CodeGuardConversation, CodeGuardChatMessage, CodeGuardProposal } from '../types/global'

type ReviewFilter = 'all' | 'pending' | 'applied' | 'dismissed' | 'critical' | 'warning' | 'suggestion' | 'optimization'

interface CodeGuardState {
  // Reviews
  reviews: CodeGuardReview[]
  scans: CodeGuardScan[]
  loading: boolean
  activeFilter: ReviewFilter
  selectedReviewId: string | null
  scanInProgress: boolean
  scanError: string | null

  // Chat
  conversations: CodeGuardConversation[]
  activeConversationId: string | null
  chatMessages: CodeGuardChatMessage[]
  chatStreaming: boolean
  chatMode: boolean  // true = chat tab, false = reviews tab

  // Review actions
  setReviews: (reviews: CodeGuardReview[]) => void
  addReview: (review: CodeGuardReview) => void
  updateReview: (id: string, updates: Partial<CodeGuardReview>) => void
  removeReview: (id: string) => void

  setScans: (scans: CodeGuardScan[]) => void
  addScan: (scan: CodeGuardScan) => void
  updateScan: (id: string, updates: Partial<CodeGuardScan>) => void

  setLoading: (loading: boolean) => void
  setActiveFilter: (filter: ReviewFilter) => void
  setSelectedReviewId: (id: string | null) => void
  setScanInProgress: (inProgress: boolean) => void
  setScanError: (error: string | null) => void

  // Chat actions
  setConversations: (conversations: CodeGuardConversation[]) => void
  addConversation: (conversation: CodeGuardConversation) => void
  removeConversation: (id: string) => void
  setActiveConversationId: (id: string | null) => void
  setChatMessages: (messages: CodeGuardChatMessage[]) => void
  addChatMessage: (message: CodeGuardChatMessage) => void
  appendToLastAssistant: (chunk: string) => void
  addProposalToLastAssistant: (proposal: CodeGuardProposal) => void
  updateProposalStatus: (messageId: string, proposalId: string, status: CodeGuardProposal['status'], error?: string) => void
  finalizeAssistantStream: () => void
  setChatStreaming: (streaming: boolean) => void
  setChatMode: (mode: boolean) => void
  clearChat: () => void
}

export const useCodeGuardStore = create<CodeGuardState>()((set) => ({
  // Reviews
  reviews: [],
  scans: [],
  loading: false,
  activeFilter: 'all',
  selectedReviewId: null,
  scanInProgress: false,
  scanError: null,

  // Chat
  conversations: [],
  activeConversationId: null,
  chatMessages: [],
  chatStreaming: false,
  chatMode: false,

  // Review actions
  setReviews: (reviews) => set({ reviews }),
  addReview: (review) => set((s) => ({ reviews: [review, ...s.reviews] })),
  updateReview: (id, updates) =>
    set((s) => ({
      reviews: s.reviews.map((r) => (r.id === id ? { ...r, ...updates } : r)),
    })),
  removeReview: (id) =>
    set((s) => ({
      reviews: s.reviews.filter((r) => r.id !== id),
      selectedReviewId: s.selectedReviewId === id ? null : s.selectedReviewId,
    })),

  setScans: (scans) => set({ scans }),
  addScan: (scan) => set((s) => ({ scans: [scan, ...s.scans] })),
  updateScan: (id, updates) =>
    set((s) => ({
      scans: s.scans.map((sc) => (sc.id === id ? { ...sc, ...updates } : sc)),
    })),

  setLoading: (loading) => set({ loading }),
  setActiveFilter: (activeFilter) => set({ activeFilter }),
  setSelectedReviewId: (selectedReviewId) => set({ selectedReviewId }),
  setScanInProgress: (scanInProgress) => set({ scanInProgress }),
  setScanError: (scanError) => set({ scanError }),

  // Chat actions
  setConversations: (conversations) => set({ conversations }),
  addConversation: (conversation) => set((s) => ({ conversations: [conversation, ...s.conversations] })),
  removeConversation: (id) =>
    set((s) => ({
      conversations: s.conversations.filter((c) => c.id !== id),
      activeConversationId: s.activeConversationId === id ? null : s.activeConversationId,
    })),
  setActiveConversationId: (activeConversationId) => set({ activeConversationId }),
  setChatMessages: (chatMessages) => set({ chatMessages }),
  addChatMessage: (message) => set((s) => ({ chatMessages: [...s.chatMessages, message] })),
  appendToLastAssistant: (chunk) =>
    set((s) => {
      const msgs = [...s.chatMessages]
      const last = msgs[msgs.length - 1]
      if (last?.role === 'assistant') {
        msgs[msgs.length - 1] = { ...last, content: last.content + chunk }
      }
      return { chatMessages: msgs }
    }),
  addProposalToLastAssistant: (proposal) =>
    set((s) => {
      const msgs = [...s.chatMessages]
      const last = msgs[msgs.length - 1]
      if (last?.role === 'assistant') {
        msgs[msgs.length - 1] = { ...last, proposals: [...last.proposals, proposal] }
      }
      return { chatMessages: msgs }
    }),
  updateProposalStatus: (messageId, proposalId, status, error) =>
    set((s) => ({
      chatMessages: s.chatMessages.map((m) =>
        m.id === messageId
          ? {
              ...m,
              proposals: m.proposals.map((p) =>
                p.id === proposalId ? { ...p, status, error } : p
              ),
            }
          : m
      ),
    })),
  finalizeAssistantStream: () => set({ chatStreaming: false }),
  setChatStreaming: (chatStreaming) => set({ chatStreaming }),
  setChatMode: (chatMode) => set({ chatMode }),
  clearChat: () => set({ chatMessages: [], activeConversationId: null }),
}))
