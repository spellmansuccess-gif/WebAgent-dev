import React, { useState, useEffect } from 'react'
import { useWorkflowLibraryStore } from '../store/workflowLibrary.store'
import type { WorkflowRecording, SimilarWorkflowMatch, ReplayResult } from '../../electron/services/workflowSchema'

// ── ReplayProgressModal ───────────────────────────────────────────────────────

function ReplayProgressModal({ result, onClose }: { result: ReplayResult | null; onClose: () => void }) {
  if (!result) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="bg-zinc-900 border border-zinc-700 rounded-xl p-6 w-96 shadow-2xl">
        <h3 className="text-white font-semibold text-lg mb-3">
          {result.success ? '✅ Replay Successful' : '❌ Replay Failed'}
        </h3>
        <div className="space-y-2 text-sm text-zinc-300">
          <p>Steps completed: <span className="text-cyan-400 font-medium">{result.stepsCompleted}</span></p>
          <p>Steps failed: <span className={result.stepsFailed > 0 ? 'text-red-400' : 'text-zinc-400'}>{result.stepsFailed}</span></p>
          <p>Duration: <span className="text-zinc-200">{(result.latencyMs / 1000).toFixed(1)}s</span></p>
          {result.failureReason && (
            <p className="text-red-400 text-xs mt-2 bg-red-950/30 rounded p-2">{result.failureReason}</p>
          )}
        </div>
        <button
          onClick={onClose}
          className="mt-4 w-full bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-semibold rounded-lg py-2 transition-colors"
        >
          Close
        </button>
      </div>
    </div>
  )
}

// ── WorkflowCard ──────────────────────────────────────────────────────────────

function WorkflowCard({ workflow }: { workflow: WorkflowRecording }) {
  const [expanded, setExpanded] = useState(false)
  const [replaying, setReplaying] = useState(false)
  const { deleteWorkflow, replayWorkflow, setReplayResult } = useWorkflowLibraryStore()

  const successRate = workflow.runCount > 0
    ? Math.round((workflow.successCount / workflow.runCount) * 100)
    : null

  const replayableSteps = workflow.steps.filter(s => s.replayable)

  async function handleReplay() {
    setReplaying(true)
    try {
      const result = await replayWorkflow(workflow.id)
      setReplayResult(result)
    } finally {
      setReplaying(false)
    }
  }

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 hover:border-zinc-700 transition-colors">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-base">📋</span>
            <h3 className="text-white font-medium text-sm truncate">{workflow.name}</h3>
          </div>

          <div className="flex items-center gap-3 text-xs text-zinc-500 mb-2">
            {workflow.runCount > 0 ? (
              <>
                <span className={successRate !== null && successRate >= 70 ? 'text-green-400' : 'text-yellow-400'}>
                  {successRate !== null && successRate >= 70 ? '✅' : '⚠️'} {successRate}% success
                </span>
                <span>{workflow.runCount} run{workflow.runCount !== 1 ? 's' : ''}</span>
                <span>avg {(workflow.avgLatencyMs / 1000).toFixed(1)}s</span>
              </>
            ) : (
              <span className="text-zinc-600">Not yet run</span>
            )}
          </div>

          {workflow.tags.length > 0 && (
            <div className="flex flex-wrap gap-1 mb-2">
              {workflow.tags.map(tag => (
                <span key={tag} className="px-1.5 py-0.5 bg-zinc-800 text-zinc-400 text-xs rounded">
                  {tag}
                </span>
              ))}
            </div>
          )}

          {replayableSteps.length > 0 && (
            <p className="text-xs text-zinc-600 truncate">
              {replayableSteps.map(s => s.toolName).join(' → ')}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5 shrink-0">
          <button
            onClick={handleReplay}
            disabled={replaying || replayableSteps.length === 0}
            className="flex items-center gap-1 px-3 py-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-400 text-xs rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {replaying ? '⏳' : '▶'} Replay
          </button>
          <button
            onClick={() => setExpanded(e => !e)}
            className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-400 text-xs rounded-lg transition-colors"
          >
            {expanded ? '▲ Hide' : '▼ Steps'}
          </button>
          <button
            onClick={() => deleteWorkflow(workflow.id)}
            className="px-3 py-1.5 bg-zinc-800 hover:bg-red-900/40 text-zinc-500 hover:text-red-400 text-xs rounded-lg transition-colors"
          >
            🗑
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-3 border-t border-zinc-800 pt-3 space-y-1">
          {replayableSteps.map(step => (
            <div key={step.id} className="flex items-center gap-2 text-xs text-zinc-500">
              <span className="text-zinc-700">{step.stepNumber}.</span>
              <span className="font-mono text-cyan-600">{step.toolName}</span>
              {step.primarySelector && (
                <span className="text-zinc-700 truncate max-w-[200px]">{step.primarySelector}</span>
              )}
              {step.timingMs > 0 && (
                <span className="text-zinc-700 ml-auto shrink-0">{step.timingMs}ms</span>
              )}
            </div>
          ))}
          {replayableSteps.length === 0 && (
            <p className="text-xs text-zinc-600">No replayable steps recorded.</p>
          )}
        </div>
      )}
    </div>
  )
}

// ── SimilarWorkflowBanner ────────────────────────────────────────────────────

export function SimilarWorkflowBanner() {
  const { similarWorkflows, replayWorkflow, setReplayResult } = useWorkflowLibraryStore()
  const [replaying, setReplaying] = useState(false)

  const top = similarWorkflows[0]
  if (!top || top.confidence < 0.5) return null

  async function handleReplay() {
    setReplaying(true)
    try {
      const result = await replayWorkflow(top.workflow.id)
      setReplayResult(result)
    } finally {
      setReplaying(false)
    }
  }

  return (
    <div className="flex items-center gap-3 bg-yellow-950/40 border border-yellow-700/40 rounded-xl px-4 py-2.5 mb-3">
      <span className="text-yellow-400 text-sm">⚡</span>
      <div className="flex-1 min-w-0">
        <p className="text-yellow-200 text-sm font-medium truncate">"{top.workflow.name}"</p>
        <p className="text-yellow-600 text-xs">{Math.round(top.confidence * 100)}% match</p>
      </div>
      <button
        onClick={handleReplay}
        disabled={replaying}
        className="shrink-0 px-3 py-1.5 bg-yellow-500/20 hover:bg-yellow-500/30 border border-yellow-500/40 text-yellow-300 text-xs rounded-lg transition-colors disabled:opacity-40"
      >
        {replaying ? 'Running...' : 'Replay'}
      </button>
    </div>
  )
}

// ── WorkflowLibraryPanel ──────────────────────────────────────────────────────

export function WorkflowLibraryPanel() {
  const { library, replayResult, setReplayResult, refreshLibrary } = useWorkflowLibraryStore()
  const [search, setSearch] = useState('')
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    refreshLibrary()
  }, [])

  const filtered = library.filter(w =>
    !search ||
    w.name.toLowerCase().includes(search.toLowerCase()) ||
    w.triggerPattern.toLowerCase().includes(search.toLowerCase()) ||
    w.tags.some(t => t.toLowerCase().includes(search.toLowerCase()))
  )

  const totalRuns = library.reduce((s, w) => s + w.runCount, 0)
  const totalSuccesses = library.reduce((s, w) => s + w.successCount, 0)
  const avgSuccess = totalRuns > 0 ? Math.round((totalSuccesses / totalRuns) * 100) : null

  async function handleExport() {
    setExporting(true)
    try {
      await (window as any).api.workflowExportBackup()
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="flex flex-col h-full bg-zinc-950 text-white">
      {/* Header */}
      <div className="px-4 py-3 border-b border-zinc-800">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-zinc-200">Workflow Library</h2>
          <button
            onClick={handleExport}
            disabled={exporting}
            className="text-xs text-zinc-500 hover:text-cyan-400 transition-colors disabled:opacity-40"
          >
            {exporting ? 'Exporting...' : 'Export Backup'}
          </button>
        </div>

        <div className="relative mb-2">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 text-sm">🔍</span>
          <input
            type="text"
            placeholder="Search workflows..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full bg-zinc-900 border border-zinc-800 rounded-lg pl-8 pr-3 py-2 text-sm text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-cyan-500/50 transition-colors"
          />
        </div>

        <div className="flex items-center gap-3 text-xs text-zinc-600">
          <span>{library.length} workflow{library.length !== 1 ? 's' : ''}</span>
          {avgSuccess !== null && (
            <span className="text-zinc-500">{avgSuccess}% avg success</span>
          )}
        </div>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <p className="text-zinc-600 text-sm">
              {library.length === 0
                ? 'No workflows recorded yet.\nRun an agent task to start building your library.'
                : 'No workflows match your search.'}
            </p>
          </div>
        ) : (
          filtered.map(w => <WorkflowCard key={w.id} workflow={w} />)
        )}
      </div>

      {/* Replay result modal */}
      <ReplayProgressModal result={replayResult} onClose={() => setReplayResult(null)} />
    </div>
  )
}
