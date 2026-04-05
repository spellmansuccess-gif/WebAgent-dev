import React, { useState } from 'react'
import { X, CheckCircle, XCircle, Clock, Loader, History } from 'lucide-react'
import type { AgentRun } from '../../types/global'
import { cn, formatDate } from '../../lib/utils'

function HistoryItem({ run, onDelete }: { run: AgentRun; onDelete: (id: string) => void }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)

  const statusIcon =
    run.status === 'completed' ? <CheckCircle className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
    : run.status === 'error'   ? <XCircle className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />
    : run.status === 'cancelled' ? <XCircle className="w-3.5 h-3.5 text-text-tertiary flex-shrink-0" />
    : <Loader className="w-3.5 h-3.5 text-accent-cyan animate-spin flex-shrink-0" />

  return (
    <div className="border-b border-border-subtle last:border-0 group">
      <div
        onClick={() => setExpanded(v => !v)}
        className="w-full flex items-start gap-2.5 px-3 py-2.5 text-left hover:bg-bg-secondary transition-colors no-drag-region cursor-pointer"
      >
        <div className="mt-0.5 flex-shrink-0">{statusIcon}</div>
        <div className="flex-1 min-w-0">
          <p className="text-xs text-text-primary truncate selectable">{run.input}</p>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-[10px] text-text-tertiary flex items-center gap-1">
              <Clock className="w-2.5 h-2.5" />
              {formatDate(run.created_at)}
            </span>
            {run.status === 'completed' && run.tokens_output > 0 && (
              <span className="text-[10px] text-text-tertiary tabular-nums">
                {((run.tokens_input + run.tokens_output) / 1000).toFixed(1)}k · {(run.latency_ms / 1000).toFixed(1)}s
              </span>
            )}
            {(run as any).cost_usd > 0 && (
              <span className="text-[10px] text-emerald-400/70 tabular-nums">
                ${(run as any).cost_usd.toFixed(4)}
              </span>
            )}
          </div>
        </div>
        <button
          onClick={e => { e.stopPropagation(); onDelete(run.id) }}
          className="opacity-0 group-hover:opacity-100 p-1 rounded text-text-tertiary hover:text-red-400 transition-all flex-shrink-0 no-drag-region"
        >
          <X className="w-3 h-3" />
        </button>
      </div>

      {expanded && (
        <div className="px-3 pb-2.5 pt-0 space-y-1.5">
          {run.output && (
            <pre className="text-xs font-mono text-text-secondary whitespace-pre-wrap leading-relaxed selectable max-h-40 overflow-y-auto bg-bg-tertiary rounded-lg p-2">
              {run.output}
            </pre>
          )}
          {run.error && (
            <p className="text-xs text-red-400 font-mono selectable bg-red-500/8 rounded-lg p-2">{run.error}</p>
          )}
          {run.failure_summary && !run.error && (
            <p className="text-xs text-text-tertiary italic">{run.failure_summary}</p>
          )}
        </div>
      )}
    </div>
  )
}

interface HistoryDrawerProps {
  show: boolean
  onClose: () => void
  runs: AgentRun[]
  onDelete: (id: string) => void
}

export function HistoryDrawer({ show, onClose, runs, onDelete }: HistoryDrawerProps): React.JSX.Element {
  return (
    <>
      {/* Backdrop */}
      <div
        className={cn(
          'absolute inset-0 z-20 bg-black/50 backdrop-blur-[2px] transition-opacity duration-200',
          show ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        )}
        onClick={onClose}
      />

      {/* Drawer panel */}
      <div
        className={cn(
          'absolute left-0 top-0 bottom-0 z-30 w-[300px] bg-bg-elevated border-r border-border-default flex flex-col shadow-2xl',
          'transition-transform duration-200 ease-out',
          show ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        {/* Header */}
        <div className="flex items-center gap-2 px-3 py-3 border-b border-border-subtle flex-shrink-0">
          <History className="w-4 h-4 text-text-secondary flex-shrink-0" />
          <span className="text-sm font-semibold text-text-primary flex-1">Run History</span>
          <span className="text-xs text-text-tertiary">{runs.length} runs</span>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-text-tertiary hover:text-text-primary hover:bg-bg-tertiary transition-colors no-drag-region"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Run list */}
        <div className="flex-1 overflow-y-auto">
          {runs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-center px-4">
              <History className="w-8 h-8 text-text-tertiary opacity-40" />
              <p className="text-xs text-text-tertiary">No runs yet.<br />Run a task to see history here.</p>
            </div>
          ) : (
            runs.map(run => <HistoryItem key={run.id} run={run} onDelete={onDelete} />)
          )}
        </div>
      </div>
    </>
  )
}
