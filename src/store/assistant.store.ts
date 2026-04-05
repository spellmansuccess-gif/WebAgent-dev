import { create } from 'zustand'
import type { AssistantFolder, AssistantConversation, AssistantMessage, AssistantModel, AssistantToolCall, AssistantTerminalCommand, CodeGuardProposal } from '../types/global'

interface AssistantState {
  folders: AssistantFolder[]
  conversations: AssistantConversation[]
  activeConversationId: string | null
  messages: AssistantMessage[]
  streaming: boolean
  selectedModel: AssistantModel

  setFolders: (f: AssistantFolder[]) => void
  addFolder: (f: AssistantFolder) => void
  removeFolder: (id: string) => void
  setConversations: (c: AssistantConversation[]) => void
  addConversation: (c: AssistantConversation) => void
  removeConversation: (id: string) => void
  setActiveConversationId: (id: string | null) => void
  setMessages: (m: AssistantMessage[]) => void
  addMessage: (m: AssistantMessage) => void
  appendToLastAssistant: (chunk: string) => void
  addToolCallToLastAssistant: (tc: AssistantToolCall) => void
  addProposalToLastAssistant: (p: CodeGuardProposal) => void
  updateProposalStatus: (msgId: string, propId: string, status: string, error?: string) => void
  addTerminalToLastAssistant: (cmd: AssistantTerminalCommand) => void
  updateTerminal: (msgId: string, cmdId: string, updates: Partial<AssistantTerminalCommand>) => void
  finalizeStream: () => void
  setStreaming: (s: boolean) => void
  setSelectedModel: (m: AssistantModel) => void
}

export const useAssistantStore = create<AssistantState>()((set) => ({
  folders: [], conversations: [], activeConversationId: null, messages: [],
  streaming: false, selectedModel: 'claude-sonnet-4-6',

  setFolders: (folders) => set({ folders }),
  addFolder: (f) => set(s => ({ folders: [...s.folders, f] })),
  removeFolder: (id) => set(s => ({ folders: s.folders.filter(f => f.id !== id) })),
  setConversations: (conversations) => set({ conversations }),
  addConversation: (c) => set(s => ({ conversations: [c, ...s.conversations] })),
  removeConversation: (id) => set(s => ({ conversations: s.conversations.filter(c => c.id !== id), activeConversationId: s.activeConversationId === id ? null : s.activeConversationId })),
  setActiveConversationId: (activeConversationId) => set({ activeConversationId }),
  setMessages: (messages) => set({ messages }),
  addMessage: (m) => set(s => ({ messages: [...s.messages, m] })),
  appendToLastAssistant: (chunk) => set(s => {
    const msgs = [...s.messages]; const last = msgs[msgs.length - 1]
    if (last?.role === 'assistant') msgs[msgs.length - 1] = { ...last, content: last.content + chunk }
    return { messages: msgs }
  }),
  addToolCallToLastAssistant: (tc) => set(s => {
    const msgs = [...s.messages]; const last = msgs[msgs.length - 1]
    if (last?.role === 'assistant') {
      const existing = last.tool_calls.findIndex(t => t.id === tc.id)
      const tool_calls = existing >= 0 ? last.tool_calls.map((t, i) => i === existing ? tc : t) : [...last.tool_calls, tc]
      msgs[msgs.length - 1] = { ...last, tool_calls }
    }
    return { messages: msgs }
  }),
  addProposalToLastAssistant: (p) => set(s => {
    const msgs = [...s.messages]; const last = msgs[msgs.length - 1]
    if (last?.role === 'assistant') msgs[msgs.length - 1] = { ...last, proposals: [...last.proposals, p] }
    return { messages: msgs }
  }),
  updateProposalStatus: (msgId, propId, status, error) => set(s => ({
    messages: s.messages.map(m => m.id === msgId ? { ...m, proposals: m.proposals.map(p => p.id === propId ? { ...p, status: status as any, error } : p) } : m),
  })),
  addTerminalToLastAssistant: (cmd) => set(s => {
    const msgs = [...s.messages]; const last = msgs[msgs.length - 1]
    if (last?.role === 'assistant') {
      const existing = last.terminal_commands.findIndex(c => c.id === cmd.id)
      const terminal_commands = existing >= 0 ? last.terminal_commands.map((c, i) => i === existing ? cmd : c) : [...last.terminal_commands, cmd]
      msgs[msgs.length - 1] = { ...last, terminal_commands }
    }
    return { messages: msgs }
  }),
  updateTerminal: (msgId, cmdId, updates) => set(s => ({
    messages: s.messages.map(m => m.id === msgId ? { ...m, terminal_commands: m.terminal_commands.map(c => c.id === cmdId ? { ...c, ...updates } : c) } : m),
  })),
  finalizeStream: () => set({ streaming: false }),
  setStreaming: (streaming) => set({ streaming }),
  setSelectedModel: (selectedModel) => set({ selectedModel }),
}))
