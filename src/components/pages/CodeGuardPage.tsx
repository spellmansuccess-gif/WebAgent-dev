import React, { useEffect, useState, useCallback, useRef } from 'react'
import {
  ShieldCheck, Play, Loader, Trash2, CheckCircle2,
  XCircle, Clock, AlertTriangle, Zap, Bug, Gauge,
  Wrench, Lock, ChevronRight, FileCode, Eye, ListChecks, Eraser,
  MessageSquare, Send, Square, Plus, User,
} from 'lucide-react'
import { useCodeGuardStore } from '../../store/codeguard.store'
import type { CodeGuardReview, CodeGuardProposal } from '../../types/global'
import { cn } from '../../lib/utils'
import { IndexPanel } from '../layout/IndexPanel'

// ── Severity helpers ───────────────────────────────────────────

function severityDot(severity: string): string {
  switch (severity) {
    case 'critical':     return 'bg-red-500'
    case 'warning':      return 'bg-amber-500'
    case 'optimization': return 'bg-emerald-500'
    default:             return 'bg-cyan-400'    // suggestion
  }
}

function severityLabel(severity: string): { text: string; cls: string } {
  switch (severity) {
    case 'critical':
      return { text: 'Critical', cls: 'text-red-400 bg-red-500/10 border border-red-500/20' }
    case 'warning':
      return { text: 'Warning', cls: 'text-amber-400 bg-amber-500/10 border border-amber-500/20' }
    case 'optimization':
      return { text: 'Optimization', cls: 'text-emerald-400 bg-emerald-500/10 border border-emerald-500/20' }
    default:
      return { text: 'Suggestion', cls: 'text-cyan-400 bg-cyan-500/10 border border-cyan-500/20' }
  }
}

function statusBadge(status: string): { text: string; cls: string; icon: React.ReactNode } {
  switch (status) {
    case 'applied':
      return { text: 'Applied', cls: 'text-emerald-400 bg-emerald-500/10', icon: <CheckCircle2 className="w-3 h-3" /> }
    case 'dismissed':
      return { text: 'Dismissed', cls: 'text-text-tertiary bg-bg-tertiary', icon: <XCircle className="w-3 h-3" /> }
    case 'failed':
      return { text: 'Failed', cls: 'text-red-400 bg-red-500/10', icon: <XCircle className="w-3 h-3" /> }
    case 'approved':
      return { text: 'Approved', cls: 'text-cyan-400 bg-cyan-500/10', icon: <CheckCircle2 className="w-3 h-3" /> }
    default:
      return { text: 'Pending', cls: 'text-amber-400 bg-amber-500/10', icon: <Clock className="w-3 h-3" /> }
  }
}

function categoryIcon(category: string): React.ReactNode {
  switch (category) {
    case 'performance':  return <Gauge className="w-3.5 h-3.5" />
    case 'reliability':  return <Wrench className="w-3.5 h-3.5" />
    case 'ux':           return <Eye className="w-3.5 h-3.5" />
    case 'security':     return <Lock className="w-3.5 h-3.5" />
    default:             return <Bug className="w-3.5 h-3.5" />
  }
}

// ── Diff viewer ────────────────────────────────────────────────

function DiffViewer({ review }: { review: CodeGuardReview }): React.JSX.Element {
  if (review.patch_format === 'search_replace') {
    if (!review.old_text && !review.new_text) {
      return <p className="text-xs text-text-tertiary italic">No changes proposed (observation only).</p>
    }
    const oldLines = (review.old_text || '').split('\n')
    const newLines = (review.new_text || '').split('\n')
    return (
      <div className="rounded-lg overflow-hidden border border-border-default text-[11px] font-mono">
        {oldLines.length > 0 && review.old_text && (
          <span className="px-3 py-0.5 block text-text-tertiary bg-bg-secondary">--- old</span>
        )}
        {oldLines.map((line, i) => (
          <span key={`old-${i}`} className="px-3 py-0.5 block whitespace-pre-wrap break-all text-red-300 bg-red-500/10">
            {`- ${line}` || ' '}
          </span>
        ))}
        {newLines.length > 0 && review.new_text && (
          <span className="px-3 py-0.5 block text-text-tertiary bg-bg-secondary">+++ new</span>
        )}
        {newLines.map((line, i) => (
          <span key={`new-${i}`} className="px-3 py-0.5 block whitespace-pre-wrap break-all text-emerald-300 bg-emerald-500/10">
            {`+ ${line}` || ' '}
          </span>
        ))}
      </div>
    )
  }

  // Legacy unified diff rendering
  const diff = review.proposed_diff || ''
  if (!diff.trim()) {
    return <p className="text-xs text-text-tertiary italic">No diff available.</p>
  }
  const lines = diff.split('\n')
  return (
    <div className="rounded-lg overflow-hidden border border-border-default text-[11px] font-mono">
      {lines.map((line, i) => {
        let cls = 'px-3 py-0.5 block whitespace-pre-wrap break-all'
        if (line.startsWith('+++') || line.startsWith('---')) {
          cls += ' text-text-tertiary bg-bg-secondary'
        } else if (line.startsWith('+')) {
          cls += ' text-emerald-300 bg-emerald-500/10'
        } else if (line.startsWith('-')) {
          cls += ' text-red-300 bg-red-500/10'
        } else if (line.startsWith('@@')) {
          cls += ' text-cyan-400 bg-cyan-500/5'
        } else {
          cls += ' text-text-secondary bg-bg-primary'
        }
        return <span key={i} className={cls}>{line || ' '}</span>
      })}
    </div>
  )
}

// ── Command Bar ────────────────────────────────────────────────

function CommandBar({ icon, title, subtitle, actions }: {
  icon: React.ReactNode
  title: string
  subtitle?: string
  actions?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="mx-4 mt-4 mb-0 px-4 py-2.5 bg-bg-elevated rounded-xl border border-border-default shadow-lg flex items-center gap-3 flex-shrink-0">
      {icon}
      <span className="text-sm font-semibold text-text-primary flex-1 truncate">{title}</span>
      {subtitle && <span className="text-xs text-text-tertiary flex-shrink-0">{subtitle}</span>}
      {actions && <div className="ml-auto flex items-center gap-1.5">{actions}</div>}
    </div>
  )
}

// ── Index Panel ────────────────────────────────────────────────

type FilterId = 'all' | 'pending' | 'applied' | 'dismissed' | 'critical' | 'warning' | 'suggestion' | 'optimization'

const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'all',          label: 'All'    },
  { id: 'pending',      label: 'Pending' },
  { id: 'critical',     label: 'Critical' },
  { id: 'applied',      label: 'Applied' },
  { id: 'dismissed',    label: 'Dismissed' },
]

function filterReviews(reviews: CodeGuardReview[], filter: FilterId): CodeGuardReview[] {
  switch (filter) {
    case 'pending':      return reviews.filter((r) => r.status === 'pending')
    case 'applied':      return reviews.filter((r) => r.status === 'applied')
    case 'dismissed':    return reviews.filter((r) => r.status === 'dismissed')
    case 'critical':     return reviews.filter((r) => r.severity === 'critical')
    case 'warning':      return reviews.filter((r) => r.severity === 'warning')
    case 'suggestion':   return reviews.filter((r) => r.severity === 'suggestion')
    case 'optimization': return reviews.filter((r) => r.severity === 'optimization')
    default:             return reviews
  }
}

export function CodeGuardIndexPanel({
  selectedId,
  onSelect,
}: {
  selectedId: string | null
  onSelect: (id: string | null) => void
}): React.JSX.Element {
  const {
    reviews, scans, loading, activeFilter, scanInProgress, scanError,
    setReviews, setScans, setLoading, setActiveFilter, setScanInProgress, setScanError,
    addReview, updateReview, removeReview, addScan, updateScan,
  } = useCodeGuardStore()

  // Load data on mount
  useEffect(() => {
    async function load() {
      setLoading(true)
      try {
        const [r, s] = await Promise.all([
          window.api.codeguardGetReviews(),
          window.api.codeguardGetScans(),
        ])
        setReviews(r)
        setScans(s)
      } catch (err) {
        console.error('[CodeGuard] load error:', err)
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  // Register event listeners
  useEffect(() => {
    window.api.onCodeguardScanProgress(({ scanId, message, progress }) => {
      updateScan(scanId, { status: 'running', summary: `${message} (${progress}%)` })
    })

    window.api.onCodeguardScanComplete(async ({ scanId, findingsCount, summary }) => {
      setScanInProgress(false)
      const failed = summary.startsWith('Scan failed:')
      updateScan(scanId, {
        status: failed ? 'failed' : 'completed',
        findings_count: findingsCount,
        summary,
        completed_at: new Date().toISOString(),
      })
      if (failed) {
        setScanError(summary.replace('Scan failed: ', ''))
      } else {
        // Refresh reviews from DB
        try {
          const fresh = await window.api.codeguardGetReviews()
          setReviews(fresh)
        } catch { /* best-effort */ }
      }
    })

    return () => {
      window.api.offCodeguardListeners()
    }
  }, [])

  async function handleRunScan() {
    if (scanInProgress) return
    setScanInProgress(true)
    setScanError(null)
    try {
      const scanId = await window.api.codeguardRunScan('incremental')
      addScan({
        id: scanId,
        scan_type: 'incremental',
        status: 'running',
        runs_analyzed: 0,
        findings_count: 0,
        summary: 'Starting…',
        error: '',
        started_at: new Date().toISOString(),
        completed_at: '',
      })
    } catch (err) {
      setScanInProgress(false)
      const msg = err instanceof Error ? err.message : String(err)
      // Strip the Electron IPC wrapper prefix for cleaner display
      const clean = msg.replace(/^Error invoking remote method '[^']+': Error: /, '')
      setScanError(clean)
    }
  }

  async function handlePatchAll() {
    const patchable = reviews.filter(
      (r) => r.status === 'pending' && r.patch_format === 'search_replace' && r.old_text && r.new_text
    )
    for (const review of patchable) {
      try {
        const result = await window.api.codeguardApplyPatch(review.id)
        if (result.success) {
          updateReview(review.id, { status: 'applied', applied_at: new Date().toISOString() })
        }
      } catch { /* skip failures, continue with next */ }
    }
    // Refresh from DB
    try { setReviews(await window.api.codeguardGetReviews()) } catch {}
  }

  async function handleClearAll() {
    for (const review of reviews) {
      try { await window.api.codeguardDeleteReview(review.id) } catch {}
    }
    setReviews([])
    onSelect(null)
  }

  async function handleDeleteReview(e: React.MouseEvent, id: string) {
    e.stopPropagation()
    try {
      await window.api.codeguardDeleteReview(id)
      removeReview(id)
    } catch {}
  }

  const filtered = filterReviews(reviews, activeFilter as FilterId)
  const pendingCount = reviews.filter((r) => r.status === 'pending').length
  const patchableCount = reviews.filter(
    (r) => r.status === 'pending' && r.patch_format === 'search_replace' && r.old_text && r.new_text
  ).length
  const latestScan = scans[0]

  return (
    <IndexPanel
      title="CodeGuard"
      count={pendingCount}
      headerExtra={
        <div className="flex items-center gap-1">
          <button
            onClick={handleRunScan}
            disabled={scanInProgress}
            className={cn(
              'flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold transition-all no-drag-region',
              scanInProgress
                ? 'bg-cyan-500/20 text-cyan-300 cursor-not-allowed animate-pulse'
                : 'bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25'
            )}
          >
            {scanInProgress
              ? <Loader className="w-3 h-3 animate-spin" />
              : <Play className="w-3 h-3" />}
            {scanInProgress ? 'Scanning…' : 'Scan'}
          </button>
          {patchableCount > 0 && (
            <button
              onClick={handlePatchAll}
              className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 transition-all no-drag-region"
              title={`Apply all ${patchableCount} pending patches`}
            >
              <ListChecks className="w-3 h-3" />
              All
            </button>
          )}
          {reviews.length > 0 && (
            <button
              onClick={handleClearAll}
              className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold text-text-tertiary hover:text-red-400 hover:bg-red-500/10 transition-all no-drag-region"
              title="Clear all reviews"
            >
              <Eraser className="w-3 h-3" />
            </button>
          )}
        </div>
      }
    >
      {/* Scan error banner */}
      {scanError && (
        <div className="mx-2 mt-2 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/20 flex items-start gap-2 flex-shrink-0">
          <AlertTriangle className="w-3.5 h-3.5 text-red-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-[11px] text-red-300 leading-tight">{scanError}</p>
          </div>
          <button
            onClick={() => setScanError(null)}
            className="text-red-400/60 hover:text-red-300 text-xs leading-none no-drag-region"
          >
            ✕
          </button>
        </div>
      )}

      {/* Latest scan status */}
      {latestScan && !scanError && (
        <div className="px-3 py-2 border-b border-border-subtle flex-shrink-0">
          <p className="text-[10px] text-text-tertiary truncate">
            {latestScan.status === 'running'
              ? `Scanning… ${latestScan.summary || ''}`
              : latestScan.summary || 'Scan complete'}
          </p>
        </div>
      )}

      {/* Filter pills */}
      <div className="flex flex-wrap gap-1 px-2 pt-2 pb-1 flex-shrink-0">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setActiveFilter(f.id)}
            className={cn(
              'px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors no-drag-region',
              activeFilter === f.id
                ? 'bg-cyan-500/15 text-cyan-400'
                : 'text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary'
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Review list */}
      {loading ? (
        <div className="flex justify-center py-8">
          <Loader className="w-4 h-4 text-cyan-400 animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 gap-2">
          <ShieldCheck className="w-7 h-7 text-text-tertiary" />
          <p className="text-xs text-text-tertiary text-center px-4">
            {reviews.length === 0
              ? 'Run a scan to detect issues'
              : 'No reviews match this filter'}
          </p>
        </div>
      ) : (
        <div className="p-1.5 space-y-0.5">
          {filtered.map((review) => {
            const status = statusBadge(review.status)
            const hasPatch = review.patch_format === 'search_replace' && review.old_text && review.new_text && review.status === 'pending'
            return (
              <button
                key={review.id}
                onClick={() => onSelect(review.id)}
                className={cn(
                  'w-full flex items-start gap-2 px-2.5 py-2 rounded-lg text-left transition-colors no-drag-region group relative',
                  selectedId === review.id
                    ? 'bg-cyan-500/10'
                    : hasPatch
                      ? 'bg-emerald-500/5 hover:bg-emerald-500/10 border border-emerald-500/10'
                      : 'hover:bg-bg-tertiary'
                )}
              >
                {/* Severity dot */}
                <span className={cn('w-2 h-2 rounded-full flex-shrink-0 mt-1.5', severityDot(review.severity))} />
                <div className="flex-1 min-w-0">
                  <p className={cn(
                    'text-xs font-medium leading-snug truncate',
                    selectedId === review.id ? 'text-cyan-400' : 'text-text-primary'
                  )}>
                    {review.title}
                  </p>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className={cn('inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-0.5 rounded', status.cls)}>
                      {status.icon}
                      {status.text}
                    </span>
                    {hasPatch && (
                      <span className="text-[9px] text-emerald-400 font-medium">patch ready</span>
                    )}
                  </div>
                </div>
                {/* Hover delete button */}
                <div
                  className="absolute right-1 top-1 opacity-0 group-hover:opacity-100 transition-opacity"
                  onClick={(e) => handleDeleteReview(e, review.id)}
                >
                  <Trash2 className="w-3 h-3 text-text-tertiary hover:text-red-400 transition-colors" />
                </div>
                <ChevronRight className={cn(
                  'w-3 h-3 flex-shrink-0 mt-1 transition-colors group-hover:hidden',
                  selectedId === review.id ? 'text-cyan-400' : 'text-text-tertiary'
                )} />
              </button>
            )
          })}
        </div>
      )}
    </IndexPanel>
  )
}

// ── Proposal Card (inline in chat) ────────────────────────────

function ProposalCard({ proposal, messageId }: { proposal: CodeGuardProposal; messageId: string }): React.JSX.Element {
  const { updateProposalStatus } = useCodeGuardStore()
  const [applying, setApplying] = useState(false)

  async function handleApply() {
    setApplying(true)
    try {
      const result = await window.api.codeguardApplyProposal(proposal.affected_file, proposal.old_text, proposal.new_text)
      updateProposalStatus(messageId, proposal.id, result.success ? 'applied' : 'error', result.error)
    } catch (err) {
      updateProposalStatus(messageId, proposal.id, 'error', err instanceof Error ? err.message : 'Unknown error')
    }
    setApplying(false)
  }

  return (
    <div className="my-2 rounded-lg border border-border-default bg-bg-secondary overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border-subtle bg-bg-tertiary">
        <FileCode className="w-3 h-3 text-cyan-400" />
        <span className="text-[10px] font-mono text-text-secondary">{proposal.affected_file}</span>
        {proposal.status === 'applied' && <CheckCircle2 className="w-3 h-3 text-emerald-400 ml-auto" />}
        {proposal.status === 'rejected' && <XCircle className="w-3 h-3 text-text-tertiary ml-auto" />}
        {proposal.status === 'error' && <AlertTriangle className="w-3 h-3 text-red-400 ml-auto" />}
      </div>
      {proposal.description && (
        <p className="px-3 py-1.5 text-[11px] text-text-secondary border-b border-border-subtle">{proposal.description}</p>
      )}
      <div className="text-[10px] font-mono max-h-48 overflow-y-auto">
        {proposal.old_text.split('\n').map((line, i) => (
          <span key={`o${i}`} className="px-3 py-0 block whitespace-pre-wrap break-all text-red-300 bg-red-500/10">- {line}</span>
        ))}
        {proposal.new_text.split('\n').map((line, i) => (
          <span key={`n${i}`} className="px-3 py-0 block whitespace-pre-wrap break-all text-emerald-300 bg-emerald-500/10">+ {line}</span>
        ))}
      </div>
      {proposal.status === 'pending' && (
        <div className="flex gap-2 px-3 py-2 border-t border-border-subtle">
          <button onClick={handleApply} disabled={applying}
            className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-semibold bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25 transition-colors no-drag-region">
            {applying ? <Loader className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
            Apply
          </button>
          <button onClick={() => updateProposalStatus(messageId, proposal.id, 'rejected')}
            className="px-2.5 py-1 rounded-md text-[10px] text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary transition-colors no-drag-region">
            Reject
          </button>
        </div>
      )}
      {proposal.status === 'error' && proposal.error && (
        <p className="px-3 py-1.5 text-[10px] text-red-300 border-t border-red-500/20">{proposal.error}</p>
      )}
    </div>
  )
}

// ── Chat Panel ────────────────────────────────────────────────

function CodeGuardChat(): React.JSX.Element {
  const {
    chatMessages, chatStreaming, activeConversationId, conversations,
    addChatMessage, appendToLastAssistant, addProposalToLastAssistant,
    finalizeAssistantStream, setChatStreaming, setActiveConversationId,
    setChatMessages, setConversations, addConversation, removeConversation,
  } = useCodeGuardStore()

  const [input, setInput] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)

  // Load conversations on mount
  useEffect(() => {
    window.api.codeguardGetConversations().then(setConversations).catch(() => {})
  }, [])

  // Load messages when conversation changes
  useEffect(() => {
    if (!activeConversationId) { setChatMessages([]); return }
    window.api.codeguardGetChatMessages(activeConversationId).then((msgs) => {
      setChatMessages(msgs.map((m: any) => ({
        ...m,
        proposals: typeof m.proposals === 'string' ? JSON.parse(m.proposals) : (m.proposals ?? []),
      })))
    }).catch(() => {})
  }, [activeConversationId])

  // Register chat event listeners
  useEffect(() => {
    window.api.onCodeguardChatChunk((chunk) => appendToLastAssistant(chunk))
    window.api.onCodeguardChatProposal((proposal: any) => addProposalToLastAssistant(proposal))
    window.api.onCodeguardChatComplete(() => finalizeAssistantStream())
    window.api.onCodeguardChatError((error) => {
      appendToLastAssistant(`\n\nError: ${error}`)
      finalizeAssistantStream()
    })
    return () => { window.api.offCodeguardChatListeners() }
  }, [])

  // Auto-scroll
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [chatMessages])

  async function handleSend() {
    if (!input.trim() || chatStreaming) return

    let convId = activeConversationId
    if (!convId) {
      convId = await window.api.codeguardCreateConversation()
      const now = new Date().toISOString()
      addConversation({ id: convId, title: input.slice(0, 60), created_at: now, updated_at: now })
      setActiveConversationId(convId)
    }

    const userMsg = { id: `u_${Date.now()}`, conversation_id: convId, role: 'user' as const, content: input, proposals: [], created_at: new Date().toISOString() }
    addChatMessage(userMsg)

    const assistantMsg = { id: `a_${Date.now()}`, conversation_id: convId, role: 'assistant' as const, content: '', proposals: [], created_at: new Date().toISOString() }
    addChatMessage(assistantMsg)

    setChatStreaming(true)
    const history = chatMessages.map((m) => ({ role: m.role, content: m.content }))
    const msg = input
    setInput('')

    try {
      await window.api.codeguardChatSend(convId, msg, history)
    } catch { finalizeAssistantStream() }
  }

  async function handleNewChat() {
    const id = await window.api.codeguardCreateConversation()
    const now = new Date().toISOString()
    addConversation({ id, title: 'New conversation', created_at: now, updated_at: now })
    setActiveConversationId(id)
    setChatMessages([])
  }

  return (
    <div className="flex flex-col h-full">
      {/* Chat messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3">
        {chatMessages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-center">
            <ShieldCheck className="w-10 h-10 text-text-tertiary" strokeWidth={1.25} />
            <p className="text-sm font-semibold text-text-secondary">CodeGuard Chat</p>
            <p className="text-xs text-text-tertiary max-w-xs">
              Ask me to edit WebAgent's code in plain English. I'll propose changes for your approval before modifying any files.
            </p>
          </div>
        )}
        {chatMessages.map((msg) => (
          <div key={msg.id} className={cn('flex gap-2', msg.role === 'user' ? 'justify-end' : 'justify-start')}>
            {msg.role === 'assistant' && (
              <ShieldCheck className="w-5 h-5 text-cyan-400 flex-shrink-0 mt-1" />
            )}
            <div className={cn(
              'max-w-[85%] rounded-xl px-3 py-2',
              msg.role === 'user'
                ? 'bg-cyan-500/15 text-text-primary'
                : 'bg-bg-secondary border border-border-default text-text-secondary'
            )}>
              <p className="text-xs whitespace-pre-wrap leading-relaxed">{msg.content}{chatStreaming && msg.role === 'assistant' && msg === chatMessages[chatMessages.length - 1] ? <span className="inline-block w-1.5 h-3 bg-cyan-400 animate-pulse ml-0.5" /> : null}</p>
              {msg.proposals.map((p) => (
                <ProposalCard key={p.id} proposal={p} messageId={msg.id} />
              ))}
            </div>
            {msg.role === 'user' && (
              <User className="w-5 h-5 text-text-tertiary flex-shrink-0 mt-1" />
            )}
          </div>
        ))}
      </div>

      {/* Input area */}
      <div className="flex-shrink-0 border-t border-border-default p-3">
        <div className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend() } }}
            placeholder="Ask CodeGuard to edit code..."
            disabled={chatStreaming}
            className="flex-1 bg-bg-tertiary border border-border-default rounded-lg px-3 py-2 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors no-drag-region"
          />
          {chatStreaming ? (
            <button onClick={() => window.api.codeguardChatCancel()} className="px-3 py-2 rounded-lg bg-red-500/15 text-red-400 hover:bg-red-500/25 transition-colors no-drag-region">
              <Square className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button onClick={handleSend} disabled={!input.trim()} className={cn(
              'px-3 py-2 rounded-lg transition-colors no-drag-region',
              input.trim() ? 'bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25' : 'bg-bg-tertiary text-text-tertiary'
            )}>
              <Send className="w-3.5 h-3.5" />
            </button>
          )}
          <button onClick={handleNewChat} className="px-3 py-2 rounded-lg text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary transition-colors no-drag-region" title="New conversation">
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Content Pane ───────────────────────────────────────────────

export function CodeGuardContent({
  selectedId,
}: {
  selectedId: string | null
}): React.JSX.Element {
  const { reviews, updateReview, removeReview, chatMode, setChatMode } = useCodeGuardStore()
  const [applyResult, setApplyResult] = useState<{ success: boolean; error?: string } | null>(null)
  const [applying, setApplying] = useState(false)

  const review = reviews.find((r) => r.id === selectedId) ?? null

  useEffect(() => {
    setApplyResult(null)
  }, [selectedId])

  useEffect(() => {
    window.api.onCodeguardPatchApplied((d) => {
      if (d.reviewId === selectedId) {
        setApplying(false)
        setApplyResult({ success: d.success, error: d.error })
        if (d.success) {
          updateReview(d.reviewId, { status: 'applied', applied_at: new Date().toISOString() })
        }
      }
    })
    return () => {
      // Only remove patchApplied — do NOT call offCodeguardListeners()
      // as that would also kill the scanProgress/scanComplete listeners
      // owned by CodeGuardIndexPanel
      window.api.offCodeguardPatchListeners()
    }
  }, [selectedId])

  const handleApply = useCallback(async () => {
    if (!review || applying) return
    setApplying(true)
    setApplyResult(null)
    try {
      const result = await window.api.codeguardApplyPatch(review.id)
      setApplying(false)
      setApplyResult(result)
      if (result.success) {
        updateReview(review.id, { status: 'applied', applied_at: new Date().toISOString() })
      }
    } catch (err) {
      setApplying(false)
      setApplyResult({ success: false, error: err instanceof Error ? err.message : 'Unknown error' })
    }
  }, [review, applying])

  const handleRevert = useCallback(async () => {
    if (!review) return
    try {
      const result = await window.api.codeguardRevertPatch(review.id)
      if (result.success) {
        updateReview(review.id, { status: 'pending', applied_at: '' })
        setApplyResult(null)
      }
    } catch (err) {
      console.error('[CodeGuard] revert error:', err)
    }
  }, [review])

  const handleDismiss = useCallback(async () => {
    if (!review) return
    try {
      await window.api.codeguardDismissReview(review.id)
      updateReview(review.id, { status: 'dismissed' })
    } catch (err) {
      console.error('[CodeGuard] dismiss error:', err)
    }
  }, [review])

  const handleDelete = useCallback(async () => {
    if (!review) return
    try {
      await window.api.codeguardDeleteReview(review.id)
      removeReview(review.id)
    } catch (err) {
      console.error('[CodeGuard] delete error:', err)
    }
  }, [review])

  // Switch to reviews tab when a review is selected
  useEffect(() => {
    if (selectedId) setChatMode(false)
  }, [selectedId])

  // Tab bar + content routing
  const showChat = chatMode || !selectedId

  // Tab bar component
  const tabBar = (
    <div className="flex items-center gap-1 px-4 pt-3 pb-1 flex-shrink-0">
      <button
        onClick={() => setChatMode(false)}
        className={cn(
          'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors no-drag-region',
          !showChat ? 'bg-cyan-500/15 text-cyan-400' : 'text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary'
        )}
      >
        <FileCode className="w-3.5 h-3.5" />
        Reviews
      </button>
      <button
        onClick={() => setChatMode(true)}
        className={cn(
          'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors no-drag-region',
          showChat ? 'bg-cyan-500/15 text-cyan-400' : 'text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary'
        )}
      >
        <MessageSquare className="w-3.5 h-3.5" />
        Chat
      </button>
    </div>
  )

  if (showChat) {
    return (
      <div className="flex flex-col h-full">
        {tabBar}
        <div className="flex-1 overflow-hidden">
          <CodeGuardChat />
        </div>
      </div>
    )
  }

  if (!review) return <div className="flex flex-col h-full">{tabBar}<div className="flex-1" /></div>

  const severity = severityLabel(review.severity)
  const status = statusBadge(review.status)
  const affectedFiles: string[] = (() => {
    try { return JSON.parse(review.affected_files) } catch { return [] }
  })()

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {tabBar}
      {/* Command bar */}
      <CommandBar
        icon={<ShieldCheck className="w-4 h-4 text-cyan-400" />}
        title={review.title}
        subtitle={status.text}
        actions={
          <>
            {review.status === 'pending' && (
              <>
                <button
                  onClick={handleApply}
                  disabled={applying || review.patch_format === 'unified' || (!review.old_text && !review.new_text)}
                  className={cn(
                    'flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition-all no-drag-region',
                    applying
                      ? 'bg-cyan-500/20 text-cyan-300 cursor-not-allowed'
                      : review.proposed_diff
                        ? 'bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25'
                        : 'opacity-40 cursor-not-allowed text-text-tertiary bg-bg-tertiary'
                  )}
                >
                  {applying ? <Loader className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
                  Apply Patch
                </button>
                <button
                  onClick={handleDismiss}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-text-tertiary hover:text-amber-400 hover:bg-amber-500/10 transition-all no-drag-region"
                >
                  <XCircle className="w-3 h-3" />
                  Dismiss
                </button>
              </>
            )}
            {review.status === 'applied' && (
              <button
                onClick={handleRevert}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-text-tertiary hover:text-amber-400 hover:bg-amber-500/10 transition-all no-drag-region"
              >
                <AlertTriangle className="w-3 h-3" />
                Revert
              </button>
            )}
            <button
              onClick={handleDelete}
              className="p-1 rounded-lg text-text-tertiary hover:text-red-400 hover:bg-red-500/10 transition-all no-drag-region"
              title="Delete review"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </>
        }
      />

      <div className="flex-1 overflow-y-auto p-6 selectable space-y-4">

        {/* Success banner */}
        {applyResult?.success && (
          <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
            <span className="text-xs font-medium text-emerald-300">Patch applied successfully. A backup was created.</span>
          </div>
        )}
        {applyResult && !applyResult.success && (
          <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20">
            <XCircle className="w-4 h-4 text-red-400 flex-shrink-0" />
            <span className="text-xs font-medium text-red-300">{applyResult.error ?? 'Patch failed.'}</span>
          </div>
        )}

        {/* Meta row */}
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn('text-xs font-semibold px-2.5 py-1 rounded-lg capitalize', severity.cls)}>
            {severity.text}
          </span>
          <span className={cn('inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-lg', status.cls)}>
            {status.icon}
            {status.text}
          </span>
          <span className="inline-flex items-center gap-1 text-xs text-text-tertiary bg-bg-tertiary px-2.5 py-1 rounded-lg capitalize">
            {categoryIcon(review.category)}
            {review.category}
          </span>
          {review.patch_format === 'unified' && review.proposed_diff && (
            <span className="text-[10px] text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-lg">
              Legacy diff (read-only)
            </span>
          )}
        </div>

        {/* Description */}
        {review.description && (
          <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
            <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-2">Description</p>
            <p className="text-sm text-text-secondary whitespace-pre-wrap leading-relaxed">{review.description}</p>
          </div>
        )}

        {/* Affected files */}
        {affectedFiles.length > 0 && (
          <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
            <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-2">Affected Files</p>
            <div className="space-y-1">
              {affectedFiles.map((f, i) => (
                <div key={i} className="flex items-center gap-2 text-xs text-text-secondary font-mono">
                  <FileCode className="w-3.5 h-3.5 text-cyan-400 flex-shrink-0" />
                  {f}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Evidence */}
        {review.evidence && (
          <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
            <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-2">Evidence from Run Logs</p>
            <p className="text-xs text-text-tertiary font-mono whitespace-pre-wrap leading-relaxed">
              {review.evidence}
            </p>
          </div>
        )}

        {/* Proposed diff */}
        <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
          <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-2">Proposed Diff</p>
          <DiffViewer review={review} />
        </div>

        {/* Applied at */}
        {review.applied_at && (
          <p className="text-[10px] text-text-tertiary">
            Applied {new Date(review.applied_at).toLocaleString()}
          </p>
        )}
      </div>
    </div>
  )
}
