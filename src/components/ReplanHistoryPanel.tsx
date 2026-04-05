/**
 * ReplanHistoryPanel.tsx
 *
 * Collapsible panel showing the full replan history log.
 * Designed to be embedded in the Workflows section.
 *
 * New file — does not modify WorkflowsPage.tsx.
 * Add <ReplanHistoryPanel /> anywhere inside WorkflowsPage to activate.
 */

import React, { useEffect, useState } from 'react'
import { useReplanStore } from '../store/replan.store'
import type { ReplanHistoryEntry } from '../store/replan.store'

function outcomeIcon(outcome: string) {
  if (outcome === 'success') return '✅'
  if (outcome === 'failure') return '❌'
  return '⏳'
}

function outcomeColor(outcome: string) {
  if (outcome === 'success') return 'text-green-400'
  if (outcome === 'failure') return 'text-red-400'
  return 'text-zinc-500'
}

interface EntryCardProps {
  entry: ReplanHistoryEntry
}

function EntryCard({ entry }: EntryCardProps) {
  const [expanded, setExpanded] = useState(false)
  const date = new Date(entry.timestamp).toLocaleString()

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-3 hover:border-zinc-700 transition-colors">
      <div className="flex items-start gap-2">
        <span className="text-base mt-0.5">{outcomeIcon(entry.outcome)}</span>
        <div className="flex-1 min-w-0">
          <p className="text-sm text-zinc-200 font-medium truncate">{entry.taskDescription}</p>
          <div className="flex items-center gap-3 text-xs text-zinc-600 mt-0.5">
            <span>{date}</span>
            <span className="capitalize">{entry.loopType?.replace('_', ' ')}</span>
            <span className={outcomeColor(entry.outcome)}>{entry.outcome}</span>
            <span className={entry.triggerType === 'user' ? 'text-cyan-600' : 'text-zinc-600'}>
              {entry.triggerType === 'user' ? 'User triggered' : 'Auto'}
            </span>
          </div>
        </div>
        <button
          onClick={() => setExpanded(e => !e)}
          className="shrink-0 text-xs text-zinc-600 hover:text-zinc-400 px-2 py-1 rounded"
        >
          {expanded ? '▲' : '▼'}
        </button>
      </div>

      {expanded && (
        <div className="mt-3 pt-3 border-t border-zinc-800 space-y-2 text-xs text-zinc-500">
          <p><span className="text-zinc-400 font-medium">Root cause:</span> {entry.rootCause}</p>
          <p><span className="text-zinc-400 font-medium">URL:</span> <span className="font-mono">{entry.url}</span></p>
        </div>
      )}
    </div>
  )
}

// ── ReplanHistoryPanel ────────────────────────────────────────────────────────

export function ReplanHistoryPanel() {
  const { history, setHistory } = useReplanStore()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const api = (window as any).api
      const raw = await api.replanGetHistory()
      const entries: ReplanHistoryEntry[] = (raw || []).map((e: any) => ({
        id: e.id,
        timestamp: e.timestamp,
        taskDescription: e.taskDescription,
        triggerType: e.triggerType,
        loopType: e.loopReport?.loopType || 'unknown',
        rootCause: e.failureAnalysis?.rootCause || '',
        outcome: e.replanOutcome,
        url: e.url || '',
      }))
      setHistory(entries)
    } catch (err) {
      console.error('[ReplanHistoryPanel] load error:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open && !history.length) load()
  }, [open])

  const successCount = history.filter(e => e.outcome === 'success').length
  const rate = history.length > 0 ? Math.round((successCount / history.length) * 100) : null

  return (
    <div className="mt-4 border border-zinc-800 rounded-xl overflow-hidden">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-4 py-3 bg-zinc-900 hover:bg-zinc-800/80 transition-colors text-left"
      >
        <div className="flex items-center gap-2">
          <span className="text-base">🔄</span>
          <span className="text-sm font-semibold text-zinc-200">Replan Log</span>
          {history.length > 0 && (
            <span className="text-xs text-zinc-500">{history.length} event{history.length !== 1 ? 's' : ''}</span>
          )}
          {rate !== null && (
            <span className="text-xs text-green-500">{rate}% success rate</span>
          )}
        </div>
        <span className="text-zinc-600 text-sm">{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div className="bg-zinc-950 px-3 py-3 space-y-2 max-h-80 overflow-y-auto">
          {loading && (
            <p className="text-xs text-zinc-600 text-center py-4">Loading history…</p>
          )}
          {!loading && history.length === 0 && (
            <p className="text-xs text-zinc-600 text-center py-4">
              No replans recorded yet. The log fills when the agent gets stuck and a replan is triggered.
            </p>
          )}
          {!loading && history.map(e => <EntryCard key={e.id} entry={e} />)}
          {!loading && history.length > 0 && (
            <button
              onClick={load}
              className="w-full text-xs text-zinc-600 hover:text-zinc-400 py-2 transition-colors"
            >
              Refresh
            </button>
          )}
        </div>
      )}
    </div>
  )
}
