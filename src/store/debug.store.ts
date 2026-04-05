import { create } from 'zustand'

export interface DebugRule {
  id: string
  title: string
  content: string
  scope: 'universal' | 'platform'
  platform_hostname: string
  status: 'pending' | 'applied' | 'rejected'
  source_run_id: string
  created_at: string
}

export interface DebugAnalysis {
  id: string
  run_id: string
  summary: string
  heuristic_flags: string[]
  tool_sequence: string[]
  created_at: string
}

export interface AgentRunSummary {
  id: string
  input: string
  status: string
  created_at: string
  failure_summary: string
}

export interface AgentChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  tool_calls: string[]
  streaming?: boolean
}

type RulesTab = 'pending' | 'applied' | 'rejected'
type RightTab = 'analysis' | 'rules' | 'agent'

interface DebugState {
  rules: DebugRule[]
  runs: AgentRunSummary[]
  selectedRunId: string | null
  selectedAnalysis: DebugAnalysis | null
  rulesTab: RulesTab
  rightTab: RightTab
  loadingRuns: boolean
  loadingRules: boolean
  loadingAnalysis: boolean

  // Debug Agent chat
  agentMessages: AgentChatMessage[]
  agentStreaming: boolean
  agentStreamingText: string

  setRules: (rules: DebugRule[]) => void
  setRuns: (runs: AgentRunSummary[]) => void
  selectRun: (id: string | null) => void
  setSelectedAnalysis: (a: DebugAnalysis | null) => void
  setRulesTab: (tab: RulesTab) => void
  setRightTab: (tab: RightTab) => void
  setLoadingRuns: (v: boolean) => void
  setLoadingRules: (v: boolean) => void
  setLoadingAnalysis: (v: boolean) => void

  setAgentMessages: (msgs: AgentChatMessage[]) => void
  appendAgentMessage: (msg: AgentChatMessage) => void
  appendAgentStreamChunk: (text: string) => void
  appendAgentToolCall: (name: string) => void
  finalizeAgentStream: (toolCalls: string[]) => void
  setAgentStreaming: (v: boolean) => void
  clearAgentMessages: () => void
}

export const useDebugStore = create<DebugState>()((set) => ({
  rules: [],
  runs: [],
  selectedRunId: null,
  selectedAnalysis: null,
  rulesTab: 'pending',
  rightTab: 'rules',
  loadingRuns: false,
  loadingRules: false,
  loadingAnalysis: false,

  agentMessages: [],
  agentStreaming: false,
  agentStreamingText: '',

  setRules: (rules) => set({ rules }),
  setRuns: (runs) => set({ runs }),
  selectRun: (id) => set({ selectedRunId: id }),
  setSelectedAnalysis: (a) => set({ selectedAnalysis: a }),
  setRulesTab: (tab) => set({ rulesTab: tab }),
  setRightTab: (tab) => set({ rightTab: tab }),
  setLoadingRuns: (v) => set({ loadingRuns: v }),
  setLoadingRules: (v) => set({ loadingRules: v }),
  setLoadingAnalysis: (v) => set({ loadingAnalysis: v }),

  setAgentMessages: (msgs) => set({ agentMessages: msgs }),
  appendAgentMessage: (msg) => set(s => ({ agentMessages: [...s.agentMessages, msg] })),
  appendAgentStreamChunk: (text) => set(s => ({ agentStreamingText: s.agentStreamingText + text })),
  appendAgentToolCall: (name) => set(s => ({
    agentMessages: [...s.agentMessages, {
      id: `tool-${Date.now()}-${name}`,
      role: 'assistant',
      content: `\`${name}\``,
      tool_calls: [name],
    }]
  })),
  finalizeAgentStream: (toolCalls) => set(s => ({
    agentMessages: [
      ...s.agentMessages,
      {
        id: `assistant-${Date.now()}`,
        role: 'assistant',
        content: s.agentStreamingText,
        tool_calls: toolCalls,
      }
    ],
    agentStreamingText: '',
    agentStreaming: false,
  })),
  setAgentStreaming: (v) => set({ agentStreaming: v }),
  clearAgentMessages: () => set({ agentMessages: [], agentStreamingText: '', agentStreaming: false }),
}))
