import React, { useEffect, useRef, useState } from 'react'
import {
  Bug, CheckCircle2, XCircle, Clock, Trash2,
  Pencil, Plus, ChevronRight, AlertTriangle, Check, X,
  RefreshCw, Cpu, Globe, Bot, Send, Loader, Wrench, Sparkles
} from 'lucide-react'
import { cn } from '../../lib/utils'
import { useDebugStore, type DebugRule, type DebugAnalysis, type AgentRunSummary, type AgentChatMessage } from '../../store/debug.store'

// ── Helpers ──────────────────────────────────────────────────────────────────

function statusBadge(status: string) {
  switch (status) {
    case 'completed': return <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-medium">done</span>
    case 'error':     return <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-red-500/15 text-red-400 font-medium">error</span>
    case 'cancelled': return <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-zinc-700 text-text-tertiary font-medium">cancelled</span>
    default:          return <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 font-medium">{status}</span>
  }
}

function formatDate(iso: string) {
  try {
    const d = new Date(iso)
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' +
           d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch { return '' }
}

// ── Markdown-lite renderer for agent messages ─────────────────────────────────

function renderContent(text: string) {
  // Bold, inline code, newlines
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\n)/g)
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**'))
      return <strong key={i} className="text-text-primary font-semibold">{part.slice(2, -2)}</strong>
    if (part.startsWith('`') && part.endsWith('`'))
      return <code key={i} className="bg-bg-tertiary text-accent-cyan px-1 py-0.5 rounded text-[11px] font-mono">{part.slice(1, -1)}</code>
    if (part === '\n') return <br key={i} />
    return part
  })
}

// ── Edit Rule Modal ───────────────────────────────────────────────────────────

function EditRuleModal({
  rule, onSave, onCancel,
}: {
  rule: DebugRule | null
  onSave: (id: string, title: string, content: string) => void
  onCancel: () => void
}) {
  const [title, setTitle] = useState(rule?.title ?? '')
  const [content, setContent] = useState(rule?.content ?? '')
  if (!rule) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="bg-bg-elevated border border-border-default rounded-2xl p-6 w-[520px] shadow-2xl">
        <h3 className="text-sm font-semibold text-text-primary mb-4">Edit Rule</h3>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-text-tertiary mb-1 block">Title</label>
            <input className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent-cyan" value={title} onChange={e => setTitle(e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-text-tertiary mb-1 block">Instruction</label>
            <textarea className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent-cyan resize-none" rows={4} value={content} onChange={e => setContent(e.target.value)} />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-5">
          <button onClick={onCancel} className="px-4 py-1.5 text-sm text-text-secondary hover:text-text-primary transition-colors">Cancel</button>
          <button onClick={() => onSave(rule.id, title.trim(), content.trim())} disabled={!title.trim() || !content.trim()} className="px-4 py-1.5 text-sm bg-accent-cyan text-black font-medium rounded-lg hover:opacity-90 transition-opacity disabled:opacity-40">Save</button>
        </div>
      </div>
    </div>
  )
}

// ── Add Rule Modal ────────────────────────────────────────────────────────────

function AddRuleModal({ onSave, onCancel }: { onSave: (title: string, content: string, scope: string, host: string) => void; onCancel: () => void }) {
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [scope, setScope] = useState<'universal' | 'platform'>('universal')
  const [host, setHost] = useState('')
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="bg-bg-elevated border border-border-default rounded-2xl p-6 w-[520px] shadow-2xl">
        <h3 className="text-sm font-semibold text-text-primary mb-4">Add Rule</h3>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-text-tertiary mb-1 block">Title</label>
            <input className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent-cyan" placeholder="Short rule title" value={title} onChange={e => setTitle(e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-text-tertiary mb-1 block">Instruction</label>
            <textarea className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent-cyan resize-none" rows={4} placeholder="Specific instruction for the agent to follow..." value={content} onChange={e => setContent(e.target.value)} />
          </div>
          <div className="flex gap-3">
            <div className="flex-1">
              <label className="text-xs text-text-tertiary mb-1 block">Scope</label>
              <select className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent-cyan" value={scope} onChange={e => setScope(e.target.value as 'universal' | 'platform')}>
                <option value="universal">Universal</option>
                <option value="platform">Platform-specific</option>
              </select>
            </div>
            {scope === 'platform' && (
              <div className="flex-1">
                <label className="text-xs text-text-tertiary mb-1 block">Hostname</label>
                <input className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent-cyan" placeholder="e.g. codefinity.com" value={host} onChange={e => setHost(e.target.value)} />
              </div>
            )}
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-5">
          <button onClick={onCancel} className="px-4 py-1.5 text-sm text-text-secondary hover:text-text-primary transition-colors">Cancel</button>
          <button onClick={() => onSave(title.trim(), content.trim(), scope, host.trim())} disabled={!title.trim() || !content.trim()} className="px-4 py-1.5 text-sm bg-accent-cyan text-black font-medium rounded-lg hover:opacity-90 transition-opacity disabled:opacity-40">Add Rule</button>
        </div>
      </div>
    </div>
  )
}

// ── Rules Panel ───────────────────────────────────────────────────────────────

function RulesPanel({ onRefreshRules }: { onRefreshRules: () => void }) {
  const { rules, rulesTab, setRulesTab, loadingRules } = useDebugStore()
  const [editingRule, setEditingRule] = useState<DebugRule | null>(null)
  const [showAdd, setShowAdd] = useState(false)
  const filtered = rules.filter(r => r.status === rulesTab)

  async function handleApply(id: string) { await window.api.debugApplyRule(id); onRefreshRules() }
  async function handleReject(id: string) { await window.api.debugRejectRule(id); onRefreshRules() }
  async function handleDelete(id: string) { await window.api.debugDeleteRule(id); onRefreshRules() }
  async function handleEdit(id: string, title: string, content: string) {
    await window.api.debugEditRule(id, title, content); setEditingRule(null); onRefreshRules()
  }
  async function handleAdd(title: string, content: string, scope: string, host: string) {
    await window.api.debugCreateRule(title, content, scope, host); setShowAdd(false); onRefreshRules()
  }

  const pendingCount = rules.filter(r => r.status === 'pending').length

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-1 px-4 pt-4 pb-3 border-b border-border-subtle flex-shrink-0">
        {(['pending', 'applied', 'rejected'] as const).map(tab => (
          <button key={tab} onClick={() => setRulesTab(tab)} className={cn('px-3 py-1.5 text-xs font-medium rounded-lg transition-colors capitalize relative', rulesTab === tab ? 'bg-accent-cyan/10 text-accent-cyan' : 'text-text-tertiary hover:text-text-secondary')}>
            {tab}
            {tab === 'pending' && pendingCount > 0 && (
              <span className="ml-1 inline-flex items-center justify-center w-4 h-4 text-[9px] bg-amber-500 text-black rounded-full font-bold">{pendingCount}</span>
            )}
          </button>
        ))}
        <div className="ml-auto">
          <button onClick={() => setShowAdd(true)} className="flex items-center gap-1 px-2.5 py-1.5 text-xs text-text-tertiary hover:text-accent-cyan hover:bg-accent-cyan/10 rounded-lg transition-colors">
            <Plus className="w-3 h-3" /> Add
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {loadingRules ? (
          <div className="flex justify-center pt-8"><RefreshCw className="w-4 h-4 animate-spin text-text-tertiary" /></div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-12 text-text-tertiary text-sm">{rulesTab === 'pending' ? 'No rules pending review' : `No ${rulesTab} rules`}</div>
        ) : (
          filtered.map(rule => (
            <div key={rule.id} className="bg-bg-secondary border border-border-subtle rounded-xl p-3">
              <div className="flex items-start gap-2 mb-1.5">
                {rule.scope === 'platform' ? <Globe className="w-3 h-3 text-amber-400 flex-shrink-0 mt-0.5" /> : <Cpu className="w-3 h-3 text-purple-400 flex-shrink-0 mt-0.5" />}
                <div className="flex-1 min-w-0">
                  <span className="text-xs font-semibold text-text-primary">{rule.title}</span>
                  {rule.scope === 'platform' && rule.platform_hostname && <span className="ml-2 text-[10px] text-amber-400/70">{rule.platform_hostname}</span>}
                </div>
              </div>
              <p className="text-xs text-text-secondary leading-relaxed ml-5 mb-2">{rule.content}</p>
              <div className="flex items-center gap-2 ml-5">
                {rule.source_run_id && <span className="text-[10px] text-text-tertiary truncate max-w-[120px]">from run {rule.source_run_id.slice(0, 8)}</span>}
                <span className="text-[10px] text-text-tertiary">{formatDate(rule.created_at)}</span>
                <div className="ml-auto flex items-center gap-1">
                  {rulesTab === 'pending' && (
                    <>
                      <button onClick={() => handleApply(rule.id)} className="flex items-center gap-1 px-2 py-1 text-[10px] bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 rounded-md transition-colors font-medium"><Check className="w-2.5 h-2.5" /> Apply</button>
                      <button onClick={() => handleReject(rule.id)} className="flex items-center gap-1 px-2 py-1 text-[10px] bg-red-500/15 text-red-400 hover:bg-red-500/25 rounded-md transition-colors font-medium"><X className="w-2.5 h-2.5" /> Reject</button>
                    </>
                  )}
                  <button onClick={() => setEditingRule(rule)} className="p-1 text-text-tertiary hover:text-text-primary rounded-md hover:bg-bg-tertiary transition-colors" title="Edit"><Pencil className="w-3 h-3" /></button>
                  <button onClick={() => handleDelete(rule.id)} className="p-1 text-text-tertiary hover:text-red-400 rounded-md hover:bg-red-500/10 transition-colors" title="Delete"><Trash2 className="w-3 h-3" /></button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
      {editingRule && <EditRuleModal rule={editingRule} onSave={handleEdit} onCancel={() => setEditingRule(null)} />}
      {showAdd && <AddRuleModal onSave={handleAdd} onCancel={() => setShowAdd(false)} />}
    </div>
  )
}

// ── Analysis Panel ────────────────────────────────────────────────────────────

function AnalysisPanel({ run }: { run: AgentRunSummary | null }) {
  const { selectedAnalysis, loadingAnalysis } = useDebugStore()
  if (!run) return (
    <div className="flex flex-col items-center justify-center h-full text-text-tertiary gap-3">
      <Bug className="w-8 h-8 opacity-30" />
      <p className="text-sm">Select a run to view its analysis</p>
    </div>
  )
  if (loadingAnalysis) return <div className="flex justify-center items-center h-full"><RefreshCw className="w-5 h-5 animate-spin text-text-tertiary" /></div>
  return (
    <div className="flex flex-col h-full overflow-y-auto p-4 gap-4">
      <div className="bg-bg-secondary border border-border-subtle rounded-xl p-3">
        <div className="flex items-center gap-2 mb-1">{statusBadge(run.status)}<span className="text-xs text-text-tertiary">{formatDate(run.created_at)}</span></div>
        <p className="text-sm text-text-primary line-clamp-2">{run.input}</p>
        {run.failure_summary && <p className="text-xs text-red-400 mt-1 line-clamp-2">{run.failure_summary}</p>}
      </div>
      {!selectedAnalysis ? (
        <div className="flex flex-col items-center justify-center flex-1 text-text-tertiary gap-2">
          <Clock className="w-6 h-6 opacity-40" />
          <p className="text-sm">Analysis pending</p>
          <p className="text-xs opacity-60">Post-mortem analysis is scheduled asynchronously</p>
        </div>
      ) : (
        <>
          {selectedAnalysis.summary && (
            <div>
              <h4 className="text-xs font-semibold text-text-tertiary uppercase tracking-wider mb-2">Analysis</h4>
              <p className="text-sm text-text-secondary leading-relaxed bg-bg-secondary border border-border-subtle rounded-xl p-3">{selectedAnalysis.summary}</p>
            </div>
          )}
          {selectedAnalysis.heuristic_flags.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold text-text-tertiary uppercase tracking-wider mb-2">Detected Issues</h4>
              <div className="space-y-1.5">
                {selectedAnalysis.heuristic_flags.map((flag, i) => (
                  <div key={i} className="flex items-start gap-2 bg-amber-500/8 border border-amber-500/20 rounded-lg p-2.5">
                    <AlertTriangle className="w-3 h-3 text-amber-400 flex-shrink-0 mt-0.5" />
                    <span className="text-xs text-amber-300">{flag}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {selectedAnalysis.tool_sequence.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold text-text-tertiary uppercase tracking-wider mb-2">Tool Sequence ({selectedAnalysis.tool_sequence.length} steps)</h4>
              <div className="bg-bg-secondary border border-border-subtle rounded-xl p-3 overflow-x-auto">
                <p className="text-xs text-text-tertiary font-mono leading-relaxed break-all">{selectedAnalysis.tool_sequence.join(' → ')}</p>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

// ── Chat Message Bubble ───────────────────────────────────────────────────────

function ChatBubble({ msg }: { msg: AgentChatMessage }) {
  const isUser = msg.role === 'user'
  const isToolCall = msg.tool_calls.length > 0 && !msg.content.replace(/`[^`]+`/g, '').trim()

  if (isToolCall) {
    return (
      <div className="flex items-center gap-2 py-1">
        <Wrench className="w-3 h-3 text-text-tertiary flex-shrink-0" />
        <span className="text-[11px] text-text-tertiary font-mono">{msg.content}</span>
      </div>
    )
  }

  return (
    <div className={cn('flex gap-2.5', isUser ? 'justify-end' : 'justify-start')}>
      {!isUser && (
        <div className="w-6 h-6 rounded-full bg-purple-500/20 border border-purple-500/30 flex items-center justify-center flex-shrink-0 mt-0.5">
          <Bot className="w-3 h-3 text-purple-400" />
        </div>
      )}
      <div className={cn(
        'max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-relaxed',
        isUser
          ? 'bg-accent-cyan/15 border border-accent-cyan/25 text-text-primary rounded-tr-sm'
          : 'bg-bg-secondary border border-border-subtle text-text-secondary rounded-tl-sm'
      )}>
        {msg.streaming
          ? <span className="text-text-secondary">{msg.content}<span className="inline-block w-1.5 h-3.5 bg-accent-cyan/60 ml-0.5 animate-pulse rounded-sm" /></span>
          : renderContent(msg.content)
        }
        {!msg.streaming && msg.tool_calls.filter(tc => tc !== 'auto_analysis').length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1.5 pt-1.5 border-t border-border-subtle/50">
            {msg.tool_calls.filter(tc => tc !== 'auto_analysis').map((tc, i) => (
              <span key={i} className="text-[10px] text-text-tertiary bg-bg-tertiary px-1.5 py-0.5 rounded font-mono">{tc}</span>
            ))}
          </div>
        )}
        {msg.tool_calls.includes('auto_analysis') && (
          <div className="flex items-center gap-1 mt-1.5 pt-1.5 border-t border-border-subtle/50">
            <Sparkles className="w-2.5 h-2.5 text-purple-400" />
            <span className="text-[10px] text-purple-400">auto-analyzed after failure</span>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Agent Chat Panel ──────────────────────────────────────────────────────────

function AgentPanel({ run, onRefreshRules }: { run: AgentRunSummary | null; onRefreshRules: () => void }) {
  const {
    agentMessages, agentStreaming, agentStreamingText,
    setAgentMessages, appendAgentMessage, appendAgentStreamChunk,
    appendAgentToolCall, finalizeAgentStream, setAgentStreaming,
  } = useDebugStore()

  const [input, setInput] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const runId = run?.id ?? null

  // Load history and set up streaming listeners
  useEffect(() => {
    window.api.debugAgentGetHistory(runId).then(history => {
      setAgentMessages(history.map(m => ({
        id: m.id,
        role: m.role as 'user' | 'assistant',
        content: m.content,
        tool_calls: m.tool_calls,
      })))
    }).catch(() => {})

    window.api.onDebugAgentChunk(data => {
      if (data.type === 'text' && data.text) appendAgentStreamChunk(data.text)
      else if (data.type === 'tool_call' && data.name) appendAgentToolCall(data.name)
    })
    window.api.onDebugAgentDone(data => {
      finalizeAgentStream(data.toolCalls)
      onRefreshRules()
    })
    window.api.onDebugAgentError(() => {
      setAgentStreaming(false)
    })

    return () => { window.api.offDebugAgentListeners() }
  }, [runId])

  // Auto-scroll
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
  }, [agentMessages, agentStreamingText])

  async function handleSend() {
    const text = input.trim()
    if (!text || agentStreaming) return
    setInput('')

    const userMsg: AgentChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: text,
      tool_calls: [],
    }
    appendAgentMessage(userMsg)
    setAgentStreaming(true)

    // Build messages for API (history + new user message)
    const allMsgs = [...agentMessages, userMsg]
      .filter(m => !m.tool_calls.includes('auto_analysis') || m.role === 'assistant')
      .map(m => ({ role: m.role, content: m.content }))

    await window.api.debugAgentChat(allMsgs, runId)
  }

  const streamingVisible = agentStreaming && agentStreamingText

  const emptyState = agentMessages.length === 0 && !agentStreaming

  return (
    <div className="flex flex-col h-full">
      {/* Context badge */}
      {run && (
        <div className="flex items-center gap-2 px-4 py-2 border-b border-border-subtle bg-bg-secondary/50 flex-shrink-0">
          <Bug className="w-3 h-3 text-text-tertiary flex-shrink-0" />
          <p className="text-[11px] text-text-tertiary truncate flex-1">
            Context: <span className="text-text-secondary">{run.input.slice(0, 80)}{run.input.length > 80 ? '…' : ''}</span>
          </p>
          {statusBadge(run.status)}
        </div>
      )}

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0">
        {emptyState && (
          <div className="flex flex-col items-center justify-center h-full text-center gap-3 text-text-tertiary">
            <div className="w-10 h-10 rounded-full bg-purple-500/15 border border-purple-500/25 flex items-center justify-center">
              <Bot className="w-5 h-5 text-purple-400" />
            </div>
            <div>
              <p className="text-sm text-text-secondary font-medium">Debug Agent</p>
              <p className="text-xs mt-1 max-w-[240px]">
                {run
                  ? `Ask me about this ${run.status === 'error' ? 'failed' : ''} run, or I can analyze it automatically.`
                  : 'Select a run to analyze it, or ask me anything about the agent.'}
              </p>
            </div>
            {run && run.status === 'error' && (
              <button
                onClick={() => {
                  setInput(`Analyze this failed run and tell me what went wrong.`)
                  inputRef.current?.focus()
                }}
                className="text-xs px-3 py-1.5 rounded-lg bg-purple-500/15 border border-purple-500/25 text-purple-300 hover:bg-purple-500/25 transition-colors"
              >
                Analyze failure →
              </button>
            )}
          </div>
        )}

        {agentMessages.map(msg => <ChatBubble key={msg.id} msg={msg} />)}

        {/* Streaming bubble */}
        {streamingVisible && (
          <div className="flex gap-2.5 justify-start">
            <div className="w-6 h-6 rounded-full bg-purple-500/20 border border-purple-500/30 flex items-center justify-center flex-shrink-0 mt-0.5">
              <Bot className="w-3 h-3 text-purple-400" />
            </div>
            <div className="max-w-[85%] rounded-2xl rounded-tl-sm px-3 py-2 text-xs leading-relaxed bg-bg-secondary border border-border-subtle text-text-secondary">
              {renderContent(agentStreamingText)}
              <span className="inline-block w-1.5 h-3.5 bg-accent-cyan/60 ml-0.5 animate-pulse rounded-sm" />
            </div>
          </div>
        )}
        {agentStreaming && !streamingVisible && (
          <div className="flex gap-2.5 justify-start">
            <div className="w-6 h-6 rounded-full bg-purple-500/20 border border-purple-500/30 flex items-center justify-center flex-shrink-0 mt-0.5">
              <Bot className="w-3 h-3 text-purple-400" />
            </div>
            <div className="flex items-center gap-1.5 px-3 py-2 rounded-2xl rounded-tl-sm bg-bg-secondary border border-border-subtle">
              <span className="w-1.5 h-1.5 rounded-full bg-text-tertiary animate-pulse" />
              <span className="w-1.5 h-1.5 rounded-full bg-text-tertiary animate-pulse [animation-delay:0.15s]" />
              <span className="w-1.5 h-1.5 rounded-full bg-text-tertiary animate-pulse [animation-delay:0.3s]" />
            </div>
          </div>
        )}
      </div>

      {/* Input bar */}
      <div className="border-t border-border-default px-3 py-2.5 flex-shrink-0 bg-bg-secondary">
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend() } }}
            placeholder={run ? 'Ask about this run… (↵ to send)' : 'Ask the Debug Agent… (↵ to send)'}
            rows={1}
            disabled={agentStreaming}
            className="flex-1 bg-bg-tertiary border border-border-default rounded-xl px-3 py-2 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan/50 transition-colors resize-none disabled:opacity-50"
            style={{ maxHeight: 100 }}
          />
          <button
            onClick={handleSend}
            disabled={!input.trim() || agentStreaming}
            className="p-2 rounded-xl bg-purple-500/20 border border-purple-500/30 text-purple-300 hover:bg-purple-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex-shrink-0"
          >
            {agentStreaming ? <Loader className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Main DebugPage ────────────────────────────────────────────────────────────

export function DebugPage(): React.JSX.Element {
  const {
    rules, runs, selectedRunId, rightTab,
    setRules, setRuns, selectRun, setSelectedAnalysis,
    setRightTab, setLoadingRuns, setLoadingRules, setLoadingAnalysis,
  } = useDebugStore()

  async function loadRuns() {
    setLoadingRuns(true)
    try { const data = await window.api.debugGetRecentRuns(); setRuns(data as any) }
    finally { setLoadingRuns(false) }
  }

  async function loadRules() {
    setLoadingRules(true)
    try { const data = await window.api.debugGetRules(); setRules(data as any) }
    finally { setLoadingRules(false) }
  }

  async function loadAnalysis(runId: string) {
    setSelectedAnalysis(null); setLoadingAnalysis(true)
    try { const data = await window.api.debugGetAnalysis(runId); setSelectedAnalysis(data as any) }
    finally { setLoadingAnalysis(false) }
  }

  useEffect(() => { loadRuns(); loadRules() }, [])

  function handleSelectRun(id: string) {
    selectRun(id)
    setRightTab('agent')
    loadAnalysis(id)
  }

  const selectedRun = runs.find(r => r.id === selectedRunId) ?? null
  const pendingCount = rules.filter(r => r.status === 'pending').length

  return (
    <div className="flex h-full bg-bg-primary">
      {/* Left panel */}
      <div className="w-[260px] flex-shrink-0 border-r border-border-default flex flex-col">
        <div className="px-4 py-3 border-b border-border-subtle flex items-center justify-between flex-shrink-0">
          <div className="flex items-center gap-2">
            <Bug className="w-4 h-4 text-accent-cyan" />
            <span className="text-sm font-semibold text-text-primary">Debug</span>
          </div>
          <button onClick={() => { loadRuns(); loadRules() }} className="p-1.5 text-text-tertiary hover:text-text-primary hover:bg-bg-tertiary rounded-lg transition-colors" title="Refresh">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Quick access buttons */}
        <button
          onClick={() => { selectRun(null); setRightTab('agent') }}
          className={cn('flex items-center gap-2 px-4 py-2.5 text-sm transition-colors border-b border-border-subtle', rightTab === 'agent' && !selectedRunId ? 'bg-purple-500/10 text-purple-300' : 'text-text-secondary hover:bg-bg-secondary')}
        >
          <Bot className="w-4 h-4" />
          <span>Debug Agent</span>
        </button>
        <button
          onClick={() => { selectRun(null); setRightTab('rules') }}
          className={cn('flex items-center gap-2 px-4 py-2.5 text-sm transition-colors border-b border-border-subtle', rightTab === 'rules' && !selectedRunId ? 'bg-accent-cyan/10 text-accent-cyan' : 'text-text-secondary hover:bg-bg-secondary')}
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>Rules Manager</span>
          {pendingCount > 0 && <span className="ml-auto flex items-center justify-center w-5 h-5 text-[10px] bg-amber-500 text-black rounded-full font-bold">{pendingCount}</span>}
        </button>

        {/* Run list */}
        <div className="flex-1 overflow-y-auto">
          <div className="px-3 py-2">
            <span className="text-[10px] uppercase tracking-wider text-text-tertiary font-semibold">Recent Runs</span>
          </div>
          {runs.map(run => (
            <button
              key={run.id}
              onClick={() => handleSelectRun(run.id)}
              className={cn('w-full text-left px-3 py-2.5 flex flex-col gap-1 transition-colors hover:bg-bg-secondary', selectedRunId === run.id ? 'bg-bg-secondary border-l-2 border-accent-cyan' : 'border-l-2 border-transparent')}
            >
              <div className="flex items-center gap-2">{statusBadge(run.status)}<span className="text-[10px] text-text-tertiary ml-auto">{formatDate(run.created_at)}</span></div>
              <p className="text-xs text-text-primary line-clamp-2 leading-relaxed">{run.input}</p>
            </button>
          ))}
          {runs.length === 0 && <div className="text-center py-8 text-text-tertiary text-xs">No runs yet</div>}
        </div>
      </div>

      {/* Right panel */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Tab bar — shown when a run is selected */}
        {selectedRunId && (
          <div className="flex items-center gap-0 px-4 pt-3 pb-0 border-b border-border-subtle flex-shrink-0">
            {(['agent', 'analysis', 'rules'] as const).map(tab => (
              <button
                key={tab}
                onClick={() => setRightTab(tab)}
                className={cn('px-3 py-2 text-xs font-medium border-b-2 transition-colors capitalize -mb-px', rightTab === tab ? 'border-accent-cyan text-accent-cyan' : 'border-transparent text-text-tertiary hover:text-text-secondary')}
              >
                {tab === 'agent' ? <span className="flex items-center gap-1"><Bot className="w-3 h-3" /> Agent</span>
                 : tab === 'analysis' ? 'Analysis'
                 : <>Rules Manager{pendingCount > 0 && <span className="ml-1 inline-flex items-center justify-center w-4 h-4 text-[9px] bg-amber-500 text-black rounded-full font-bold">{pendingCount}</span>}</>}
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-hidden">
          {rightTab === 'agent' ? (
            <AgentPanel run={selectedRun} onRefreshRules={loadRules} />
          ) : rightTab === 'analysis' ? (
            <AnalysisPanel run={selectedRun} />
          ) : (
            <RulesPanel onRefreshRules={loadRules} />
          )}
        </div>
      </div>
    </div>
  )
}
