import React, { useEffect, useState, useRef, useCallback } from 'react'
import {
  Sparkles, Plus, Send, Square, Loader, Trash2, FolderPlus, ChevronRight,
  FileCode, Paperclip, Camera, CheckCircle2, XCircle, AlertTriangle,
  Zap, Terminal, ChevronDown, User, Bot, Monitor, ShieldCheck,
} from 'lucide-react'
import { useAssistantStore } from '../../store/assistant.store'
import type { AssistantMessage, AssistantModel, CodeGuardProposal, AssistantToolCall, AssistantTerminalCommand } from '../../types/global'
import { cn } from '../../lib/utils'
import { IndexPanel } from '../layout/IndexPanel'

const MODELS: { id: AssistantModel; label: string; short: string }[] = [
  { id: 'claude-haiku-4-5-20251001', label: 'Haiku 4.5', short: 'H' },
  { id: 'claude-sonnet-4-6', label: 'Sonnet 4.6', short: 'S' },
  { id: 'claude-opus-4-6', label: 'Opus 4.6', short: 'O' },
]

// ── Proposal Card (reused pattern from CodeGuard) ──────────────

function ProposalCard({ proposal, messageId }: { proposal: CodeGuardProposal; messageId: string }): React.JSX.Element {
  const { updateProposalStatus } = useAssistantStore()
  const [applying, setApplying] = useState(false)
  async function handleApply() {
    setApplying(true)
    try {
      const result = await window.api.assistantApplyProposal(proposal.affected_file, proposal.old_text, proposal.new_text)
      updateProposalStatus(messageId, proposal.id, result.success ? 'applied' : 'error', result.error)
    } catch (err) { updateProposalStatus(messageId, proposal.id, 'error', err instanceof Error ? err.message : 'Error') }
    setApplying(false)
  }
  return (
    <div className="my-2 rounded-lg border border-border-default bg-bg-secondary overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border-subtle bg-bg-tertiary">
        <FileCode className="w-3 h-3 text-cyan-400" />
        <span className="text-[10px] font-mono text-text-secondary flex-1">{proposal.affected_file}</span>
        {proposal.status === 'applied' && <CheckCircle2 className="w-3 h-3 text-emerald-400" />}
        {proposal.status === 'error' && <AlertTriangle className="w-3 h-3 text-red-400" />}
      </div>
      {proposal.description && <p className="px-3 py-1 text-[10px] text-text-secondary border-b border-border-subtle">{proposal.description}</p>}
      <div className="text-[10px] font-mono max-h-40 overflow-y-auto">
        {proposal.old_text.split('\n').map((l, i) => <span key={`o${i}`} className="px-3 py-0 block whitespace-pre-wrap text-red-300 bg-red-500/10">- {l}</span>)}
        {proposal.new_text.split('\n').map((l, i) => <span key={`n${i}`} className="px-3 py-0 block whitespace-pre-wrap text-emerald-300 bg-emerald-500/10">+ {l}</span>)}
      </div>
      {proposal.status === 'pending' && (
        <div className="flex gap-2 px-3 py-1.5 border-t border-border-subtle">
          <button onClick={handleApply} disabled={applying} className="flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25 no-drag-region">
            {applying ? <Loader className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />} Apply
          </button>
          <button onClick={() => updateProposalStatus(messageId, proposal.id, 'rejected')} className="px-2 py-0.5 rounded text-[10px] text-text-tertiary hover:text-text-secondary no-drag-region">Reject</button>
        </div>
      )}
    </div>
  )
}

// ── Tool Call Card ─────────────────────────────────────────────

function ToolCallCard({ tc }: { tc: AssistantToolCall }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="my-1 rounded-lg border border-border-subtle bg-bg-tertiary overflow-hidden">
      <button onClick={() => setExpanded(!expanded)} className="w-full flex items-center gap-2 px-3 py-1.5 text-left no-drag-region">
        {tc.status === 'running' ? <Loader className="w-3 h-3 animate-spin text-cyan-400" /> : <CheckCircle2 className="w-3 h-3 text-emerald-400" />}
        <span className="text-[10px] font-mono text-text-secondary">{tc.name}</span>
        <ChevronDown className={cn('w-3 h-3 text-text-tertiary transition-transform', expanded && 'rotate-180')} />
      </button>
      {expanded && tc.output && <pre className="px-3 py-1 text-[9px] text-text-tertiary font-mono max-h-32 overflow-y-auto border-t border-border-subtle whitespace-pre-wrap">{tc.output}</pre>}
    </div>
  )
}

// ── Terminal Command Card ─────────────────────────────────────

function TerminalCard({ cmd, messageId }: { cmd: AssistantTerminalCommand; messageId: string }): React.JSX.Element {
  const { updateTerminal } = useAssistantStore()
  return (
    <div className="my-2 rounded-lg border border-amber-500/20 bg-amber-500/5 overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2">
        <Terminal className="w-3.5 h-3.5 text-amber-400" />
        <code className="text-[11px] text-text-primary flex-1 font-mono">{cmd.command}</code>
      </div>
      {cmd.status === 'pending' && (
        <div className="flex gap-2 px-3 py-2 border-t border-amber-500/10">
          <button onClick={() => window.api.assistantApproveTerminal(cmd.id)} className="px-2.5 py-1 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 no-drag-region">Approve</button>
          <button onClick={() => window.api.assistantRejectTerminal(cmd.id)} className="px-2.5 py-1 rounded text-[10px] text-text-tertiary hover:text-red-400 no-drag-region">Reject</button>
        </div>
      )}
      {cmd.output && <pre className="px-3 py-2 text-[10px] text-text-secondary font-mono max-h-32 overflow-y-auto border-t border-amber-500/10 whitespace-pre-wrap">{cmd.output}</pre>}
    </div>
  )
}

// ── Index Panel ───────────────────────────────────────────────

export function AssistantIndexPanel({
  selectedId,
  onSelect,
}: { selectedId: string | null; onSelect: (id: string | null) => void }): React.JSX.Element {
  const { folders, conversations, activeConversationId, setFolders, setConversations, addConversation, removeConversation, setActiveConversationId, addFolder, removeFolder, setMessages, selectedModel } = useAssistantStore()

  useEffect(() => {
    Promise.all([window.api.assistantGetFolders(), window.api.assistantGetConversations()])
      .then(([f, c]) => { setFolders(f); setConversations(c) }).catch(() => {})
  }, [])

  async function handleNewChat() {
    const id = await window.api.assistantCreateConversation(selectedModel)
    const now = new Date().toISOString()
    addConversation({ id, folder_id: '', title: 'New chat', model: selectedModel, created_at: now, updated_at: now })
    setActiveConversationId(id)
    setMessages([])
    onSelect(id)
  }

  async function handleNewFolder() {
    const name = prompt('Folder name:')
    if (!name?.trim()) return
    const id = await window.api.assistantCreateFolder(name.trim())
    addFolder({ id, name: name.trim(), color: '#06b6d4', sort_order: 0, created_at: new Date().toISOString() })
  }

  async function handleDeleteConversation(e: React.MouseEvent, id: string) {
    e.stopPropagation()
    await window.api.assistantDeleteConversation(id)
    removeConversation(id)
  }

  function selectConversation(id: string) {
    setActiveConversationId(id)
    onSelect(id)
  }

  async function handleClearAll() {
    for (const c of conversations) {
      try { await window.api.assistantDeleteConversation(c.id) } catch {}
    }
    setConversations([])
    setActiveConversationId(null)
    setMessages([])
    onSelect(null)
  }

  const unfiled = conversations.filter(c => !c.folder_id)
  const grouped = folders.map(f => ({ ...f, convos: conversations.filter(c => c.folder_id === f.id) }))

  return (
    <IndexPanel
      title="Assistant"
      count={conversations.length}
      headerExtra={
        <div className="flex gap-1">
          <button onClick={handleNewChat} className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25 no-drag-region">
            <Plus className="w-3 h-3" /> Chat
          </button>
          <button onClick={handleNewFolder} className="p-1 rounded-lg text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary no-drag-region" title="New folder">
            <FolderPlus className="w-3 h-3" />
          </button>
          {conversations.length > 0 && (
            <button onClick={handleClearAll} className="p-1 rounded-lg text-text-tertiary hover:text-red-400 hover:bg-red-500/10 no-drag-region" title="Clear all chats">
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>
      }
    >
      {/* Folders */}
      {grouped.map(folder => (
        <div key={folder.id} className="mt-1">
          <div className="flex items-center gap-2 px-3 py-1">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: folder.color }} />
            <span className="text-[10px] font-medium text-text-tertiary uppercase tracking-wide flex-1">{folder.name}</span>
            <button onClick={() => { window.api.assistantDeleteFolder(folder.id); removeFolder(folder.id) }} className="opacity-0 group-hover:opacity-100 text-text-tertiary hover:text-red-400 no-drag-region">
              <Trash2 className="w-2.5 h-2.5" />
            </button>
          </div>
          {folder.convos.map(c => (
            <button key={c.id} onClick={() => selectConversation(c.id)} className={cn(
              'w-full flex items-center gap-2 px-4 py-1.5 text-left transition-colors no-drag-region group',
              activeConversationId === c.id ? 'bg-cyan-500/10 text-cyan-400' : 'text-text-secondary hover:bg-bg-tertiary'
            )}>
              <span className="text-xs truncate flex-1">{c.title}</span>
              <span className="text-[9px] text-text-tertiary">{MODELS.find(m => m.id === c.model)?.short ?? 'S'}</span>
              <Trash2 className="w-3 h-3 text-text-tertiary opacity-0 group-hover:opacity-100 hover:text-red-400" onClick={(e) => handleDeleteConversation(e, c.id)} />
            </button>
          ))}
        </div>
      ))}

      {/* Unfiled */}
      {unfiled.length > 0 && (
        <div className="mt-1">
          {folders.length > 0 && <p className="px-3 py-1 text-[10px] text-text-tertiary uppercase tracking-wide">Unfiled</p>}
          {unfiled.map(c => (
            <button key={c.id} onClick={() => selectConversation(c.id)} className={cn(
              'w-full flex items-center gap-2 px-3 py-1.5 text-left transition-colors no-drag-region group',
              activeConversationId === c.id ? 'bg-cyan-500/10 text-cyan-400' : 'text-text-secondary hover:bg-bg-tertiary'
            )}>
              <span className="text-xs truncate flex-1">{c.title}</span>
              <span className="text-[9px] text-text-tertiary">{MODELS.find(m => m.id === c.model)?.short ?? 'S'}</span>
              <Trash2 className="w-3 h-3 text-text-tertiary opacity-0 group-hover:opacity-100 hover:text-red-400" onClick={(e) => handleDeleteConversation(e, c.id)} />
            </button>
          ))}
        </div>
      )}

      {conversations.length === 0 && (
        <div className="flex flex-col items-center justify-center py-10 gap-2">
          <Sparkles className="w-7 h-7 text-text-tertiary" />
          <p className="text-xs text-text-tertiary">Click + Chat to start</p>
        </div>
      )}
    </IndexPanel>
  )
}

// ── Content Pane ──────────────────────────────────────────────

export function AssistantContent({ selectedId }: { selectedId: string | null }): React.JSX.Element {
  const {
    messages, streaming, activeConversationId, selectedModel, conversations,
    setMessages, addMessage, addConversation, appendToLastAssistant, addToolCallToLastAssistant,
    addProposalToLastAssistant, addTerminalToLastAssistant, finalizeStream,
    setStreaming, setSelectedModel, setActiveConversationId,
  } = useAssistantStore()

  const [input, setInput] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const [showModelPicker, setShowModelPicker] = useState(false)

  // Load messages when conversation changes
  useEffect(() => {
    const convId = selectedId || activeConversationId
    if (!convId) { setMessages([]); return }
    if (selectedId) setActiveConversationId(selectedId)
    window.api.assistantGetMessages(convId).then(msgs => {
      setMessages(msgs.map((m: any) => ({
        ...m,
        attachments: typeof m.attachments === 'string' ? JSON.parse(m.attachments) : m.attachments ?? [],
        tool_calls: typeof m.tool_calls === 'string' ? JSON.parse(m.tool_calls) : m.tool_calls ?? [],
        proposals: typeof m.proposals === 'string' ? JSON.parse(m.proposals) : m.proposals ?? [],
        terminal_commands: typeof m.terminal_commands === 'string' ? JSON.parse(m.terminal_commands) : m.terminal_commands ?? [],
      })))
    }).catch(() => {})
  }, [selectedId])

  // Event listeners
  useEffect(() => {
    window.api.onAssistantChunk((chunk) => appendToLastAssistant(chunk))
    window.api.onAssistantToolCall((tc: any) => addToolCallToLastAssistant(tc))
    window.api.onAssistantProposal((p: any) => addProposalToLastAssistant(p))
    window.api.onAssistantTerminal((cmd: any) => addTerminalToLastAssistant(cmd))
    window.api.onAssistantComplete(() => finalizeStream())
    window.api.onAssistantError((error) => { appendToLastAssistant(`\n\nError: ${error}`); finalizeStream() })
    return () => { window.api.offAssistantListeners() }
  }, [])

  // Auto-scroll
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [messages])

  async function handleSend() {
    if (!input.trim() || streaming) return
    let convId = activeConversationId
    if (!convId) {
      try {
        convId = await window.api.assistantCreateConversation(selectedModel)
        const now = new Date().toISOString()
        addConversation({ id: convId, folder_id: '', title: input.slice(0, 60), model: selectedModel, created_at: now, updated_at: now })
        setActiveConversationId(convId)
      } catch (err) {
        console.error('[Assistant] Failed to create conversation:', err)
        return
      }
    }

    const userMsg: AssistantMessage = { id: `u_${Date.now()}`, conversation_id: convId, role: 'user', content: input, attachments: [], tool_calls: [], proposals: [], terminal_commands: [], created_at: new Date().toISOString() }
    addMessage(userMsg)
    const assistantMsg: AssistantMessage = { id: `a_${Date.now()}`, conversation_id: convId, role: 'assistant', content: '', attachments: [], tool_calls: [], proposals: [], terminal_commands: [], created_at: new Date().toISOString() }
    addMessage(assistantMsg)

    setStreaming(true)
    const msg = input
    setInput('')
    try { await window.api.assistantSendMessage(convId, msg) } catch { finalizeStream() }
  }

  async function handleFileUpload() {
    // Trigger native file dialog via a hidden input
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.accept = 'image/*,.pdf,.ts,.tsx,.js,.jsx,.py,.json,.css,.html,.md,.mp4,.webm'
    input.onchange = async () => {
      if (!input.files?.length || !activeConversationId) return
      for (const file of Array.from(input.files)) {
        // For Electron, we'd use the file path — for now, show the name
        appendToLastAssistant(`\n[Attached: ${file.name}]`)
      }
    }
    input.click()
  }

  async function handleScreenshot() {
    if (!activeConversationId) return
    try {
      const att = await window.api.assistantCaptureScreenshot(activeConversationId)
      appendToLastAssistant(`\n[Screenshot captured: ${att.name}]`)
    } catch {}
  }

  // Empty state
  if (!selectedId && !activeConversationId) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4 text-center px-10">
        <Sparkles className="w-14 h-14 text-cyan-400/30" strokeWidth={1.25} />
        <div>
          <p className="text-lg font-semibold text-text-primary">Assistant</p>
          <p className="text-xs text-text-tertiary mt-2 max-w-sm">
            Ask questions, analyze files, review code, and make changes to WebAgent — all through conversation. I can read your project files, search code, and execute commands.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 mt-2 max-w-md justify-center">
          {['What files handle browser automation?', 'Analyze this screenshot', 'Show recent agent run errors', 'Add error handling to main.ts'].map(s => (
            <button key={s} onClick={() => setInput(s)} className="px-3 py-1.5 rounded-lg text-[11px] text-text-secondary bg-bg-secondary border border-border-default hover:border-cyan-500/30 hover:text-cyan-400 transition-colors no-drag-region">
              {s}
            </button>
          ))}
        </div>
      </div>
    )
  }

  const conv = conversations.find(c => c.id === activeConversationId)

  return (
    <div className="flex flex-col h-full">
      {/* Header with model picker */}
      <div className="flex items-center gap-3 px-4 py-2 border-b border-border-subtle flex-shrink-0">
        <Sparkles className="w-4 h-4 text-cyan-400" />
        <span className="text-xs font-medium text-text-primary flex-1 truncate">{conv?.title ?? 'New chat'}</span>
        <div className="relative">
          <button onClick={() => setShowModelPicker(!showModelPicker)} className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium bg-bg-tertiary text-text-secondary hover:text-text-primary no-drag-region">
            {MODELS.find(m => m.id === selectedModel)?.label ?? 'Sonnet'} <ChevronDown className="w-3 h-3" />
          </button>
          {showModelPicker && (
            <div className="absolute right-0 top-8 z-50 bg-bg-elevated border border-border-default rounded-lg shadow-lg py-1 min-w-[140px]">
              {MODELS.map(m => (
                <button key={m.id} onClick={() => { setSelectedModel(m.id); setShowModelPicker(false) }}
                  className={cn('w-full px-3 py-1.5 text-left text-[11px] hover:bg-bg-tertiary no-drag-region', m.id === selectedModel ? 'text-cyan-400' : 'text-text-secondary')}>
                  {m.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map(msg => (
          <div key={msg.id} className={cn('flex gap-2', msg.role === 'user' ? 'justify-end' : 'justify-start')}>
            {msg.role === 'assistant' && <Sparkles className="w-5 h-5 text-cyan-400 flex-shrink-0 mt-1" />}
            <div className={cn('max-w-[85%] rounded-xl px-3 py-2', msg.role === 'user' ? 'bg-cyan-500/15' : 'bg-bg-secondary border border-border-default')}>
              <p className="text-xs whitespace-pre-wrap leading-relaxed text-text-primary">
                {msg.content}
                {streaming && msg.role === 'assistant' && msg === messages[messages.length - 1] && <span className="inline-block w-1.5 h-3 bg-cyan-400 animate-pulse ml-0.5" />}
              </p>
              {msg.tool_calls.map(tc => <ToolCallCard key={tc.id} tc={tc} />)}
              {msg.proposals.map(p => <ProposalCard key={p.id} proposal={p} messageId={msg.id} />)}
              {msg.terminal_commands.map(cmd => <TerminalCard key={cmd.id} cmd={cmd} messageId={msg.id} />)}
            </div>
            {msg.role === 'user' && <User className="w-5 h-5 text-text-tertiary flex-shrink-0 mt-1" />}
          </div>
        ))}
      </div>

      {/* Input */}
      <div className="flex-shrink-0 border-t border-border-default p-3">
        <div className="flex gap-2">
          <button onClick={handleFileUpload} className="p-2 rounded-lg text-text-tertiary hover:text-cyan-400 hover:bg-bg-tertiary no-drag-region" title="Attach file">
            <Paperclip className="w-4 h-4" />
          </button>
          <button onClick={handleScreenshot} className="p-2 rounded-lg text-text-tertiary hover:text-cyan-400 hover:bg-bg-tertiary no-drag-region" title="Capture screenshot">
            <Camera className="w-4 h-4" />
          </button>
          <textarea
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend() } }}
            placeholder="Ask anything..."
            disabled={streaming}
            rows={1}
            className="flex-1 bg-bg-tertiary border border-border-default rounded-lg px-3 py-2 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 resize-none no-drag-region"
          />
          {streaming ? (
            <button onClick={() => window.api.assistantCancelChat()} className="p-2 rounded-lg bg-red-500/15 text-red-400 hover:bg-red-500/25 no-drag-region"><Square className="w-4 h-4" /></button>
          ) : (
            <button onClick={handleSend} disabled={!input.trim()} className={cn('p-2 rounded-lg no-drag-region', input.trim() ? 'bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25' : 'bg-bg-tertiary text-text-tertiary')}><Send className="w-4 h-4" /></button>
          )}
        </div>
      </div>
    </div>
  )
}
