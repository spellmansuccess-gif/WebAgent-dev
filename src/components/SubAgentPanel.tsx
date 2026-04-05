/**
 * SubAgentPanel.tsx
 *
 * Live dashboard panel for the Workflow Section (and optionally Agent Section)
 * showing all sub-agent and background-search activity for an active run.
 *
 * Usage — drop this anywhere you have access to the current runId:
 *
 *   import { SubAgentPanel } from '../components/SubAgentPanel'
 *   import { useSubAgentListeners } from '../hooks/useSubAgentListeners'
 *
 *   // In your agent page component:
 *   useSubAgentListeners(currentRunId)
 *   <SubAgentPanel runId={currentRunId} />
 *
 * Events rendered:
 *   🤖 Orange — sub-agent spawned
 *   ⚡ Yellow — sub-agent progress update
 *   ✅ Green  — sub-agent complete
 *   ❌ Red    — sub-agent error
 *   🔍 Purple — background search started
 *   📋 Teal  — research complete
 *
 * Also renders:
 *   - Live Agent Dashboard: active agents with role, status, progress bar
 *   - Research Log: all searches and their summaries
 *   - Orchestrator plan view (if a multi-agent plan is active)
 */

import React, { useState, useRef, useEffect } from 'react'
import { useSubAgentStore, type SubAgentRecord, type SearchRecord } from '../store/subagent.store'

// ── Utility ────────────────────────────────────────────────────────────────

function elapsed(from: string, to?: string): string {
  const start = new Date(from).getTime()
  const end = to ? new Date(to).getTime() : Date.now()
  const ms = end - start
  if (ms < 1000) return `${ms}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`
}

function roleColor(role: string): string {
  const map: Record<string, string> = {
    form_filler: 'bg-blue-500/20 text-blue-300 border-blue-500/30',
    scraper: 'bg-purple-500/20 text-purple-300 border-purple-500/30',
    navigator: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30',
    authenticator: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/30',
    researcher: 'bg-violet-500/20 text-violet-300 border-violet-500/30',
    monitor: 'bg-teal-500/20 text-teal-300 border-teal-500/30',
    generic: 'bg-zinc-500/20 text-zinc-300 border-zinc-500/30',
  }
  return map[role] ?? map.generic
}

function statusDot(status: SubAgentRecord['status']): React.ReactElement {
  const colors = {
    running: 'bg-yellow-400 animate-pulse',
    complete: 'bg-green-400',
    error: 'bg-red-400',
    dismissed: 'bg-zinc-500',
  }
  return <span className={`inline-block w-2 h-2 rounded-full ${colors[status]}`} />
}

// ── Sub-components ─────────────────────────────────────────────────────────

interface AgentRowProps {
  agent: SubAgentRecord
}

function AgentRow({ agent }: AgentRowProps): React.ReactElement {
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="border border-zinc-800 rounded-lg overflow-hidden mb-2">
      {/* Header row */}
      <button
        className="w-full flex items-center gap-3 px-3 py-2 bg-zinc-900/60 hover:bg-zinc-800/60 transition-colors text-left"
        onClick={() => setExpanded((v) => !v)}
      >
        {statusDot(agent.status)}
        <span className={`text-xs font-medium px-2 py-0.5 rounded border ${roleColor(agent.role)}`}>
          {agent.role.replace('_', ' ')}
        </span>
        <span className="text-xs text-zinc-300 flex-1 truncate">{agent.task}</span>
        <span className="text-xs text-zinc-500 shrink-0">
          {agent.completedAt
            ? elapsed(agent.spawnedAt, agent.completedAt)
            : elapsed(agent.spawnedAt)}
        </span>
        <span className="text-zinc-600 ml-1">{expanded ? '▲' : '▼'}</span>
      </button>

      {/* Progress bar (only when running) */}
      {agent.status === 'running' && (
        <div className="h-1 bg-zinc-800">
          <div
            className="h-full bg-yellow-500 transition-all duration-500"
            style={{ width: `${agent.progress}%` }}
          />
        </div>
      )}

      {/* Expanded detail */}
      {expanded && (
        <div className="px-3 py-2 bg-zinc-950/40 space-y-1">
          {agent.status === 'running' && (
            <p className="text-xs text-zinc-400">
              <span className="text-yellow-400">⚡</span>{' '}
              {agent.currentStep} ({agent.progress}%)
            </p>
          )}
          {agent.status === 'complete' && agent.result && (
            <p className="text-xs text-green-300">
              <span className="text-green-400">✅</span> {agent.result}
            </p>
          )}
          {agent.status === 'error' && agent.error && (
            <p className="text-xs text-red-300">
              <span className="text-red-400">❌</span> {agent.error}
              {agent.recovery && <span className="text-zinc-500"> — {agent.recovery}</span>}
            </p>
          )}
          {agent.screenshot && (
            <img
              src={`data:image/jpeg;base64,${agent.screenshot}`}
              alt="final screenshot"
              className="mt-1 rounded border border-zinc-700 max-h-32 object-contain"
            />
          )}
          {agent.steps.length > 0 && (
            <div className="mt-1 space-y-0.5 max-h-24 overflow-y-auto">
              {agent.steps.slice(-8).map((step, i) => (
                <p key={i} className="text-xs text-zinc-500 font-mono truncate">
                  {step.type}: {JSON.stringify(step.data).slice(0, 80)}
                </p>
              ))}
            </div>
          )}
          <p className="text-xs text-zinc-600">ID: {agent.subRunId}</p>
        </div>
      )}
    </div>
  )
}

interface SearchRowProps {
  search: SearchRecord
}

function SearchRow({ search }: SearchRowProps): React.ReactElement {
  const [expanded, setExpanded] = useState(false)

  const statusBadge = {
    running: 'text-violet-400',
    complete: 'text-teal-400',
    error: 'text-red-400',
  }[search.status]

  const icon = { running: '🔍', complete: '📋', error: '❌' }[search.status]

  return (
    <div className="border border-zinc-800 rounded-lg overflow-hidden mb-2">
      <button
        className="w-full flex items-center gap-2 px-3 py-2 bg-zinc-900/60 hover:bg-zinc-800/60 transition-colors text-left"
        onClick={() => setExpanded((v) => !v)}
      >
        <span>{icon}</span>
        <span className={`text-xs flex-1 truncate ${statusBadge}`}>{search.query}</span>
        {search.status === 'running' && (
          <span className="text-xs text-violet-400 animate-pulse">searching…</span>
        )}
        {search.completedAt && (
          <span className="text-xs text-zinc-500">
            {elapsed(search.startedAt, search.completedAt)}
          </span>
        )}
        <span className="text-zinc-600 ml-1">{expanded ? '▲' : '▼'}</span>
      </button>

      {expanded && (
        <div className="px-3 py-2 bg-zinc-950/40 space-y-1">
          {search.summary && (
            <p className="text-xs text-teal-200 leading-relaxed">{search.summary}</p>
          )}
          {search.sources && search.sources.length > 0 && (
            <div className="mt-1 space-y-0.5">
              <p className="text-xs text-zinc-500 font-medium">Sources:</p>
              {search.sources.slice(0, 3).map((src, i) => (
                <p key={i} className="text-xs text-zinc-500 truncate">{src}</p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Activity Feed ──────────────────────────────────────────────────────────

interface FeedEntry {
  id: string
  icon: string
  color: string
  text: string
  detail?: string
  timestamp: string
}

function useFeed(
  agents: SubAgentRecord[],
  searches: SearchRecord[]
): FeedEntry[] {
  const feedRef = useRef<FeedEntry[]>([])

  // Build feed from agent and search state
  const newEntries: FeedEntry[] = []

  for (const a of agents) {
    newEntries.push({
      id: `spawn-${a.subRunId}`,
      icon: '🤖',
      color: 'text-orange-400',
      text: `Sub-agent spawned: ${a.role.replace('_', ' ')} — "${a.task.slice(0, 60)}"`,
      detail: a.subRunId,
      timestamp: a.spawnedAt,
    })
    if (a.status === 'complete') {
      newEntries.push({
        id: `complete-${a.subRunId}`,
        icon: '✅',
        color: 'text-green-400',
        text: `${a.role.replace('_', ' ')} complete${a.latencyMs ? ` in ${(a.latencyMs / 1000).toFixed(1)}s` : ''}: ${(a.result ?? '').slice(0, 80)}`,
        timestamp: a.completedAt ?? a.spawnedAt,
      })
    }
    if (a.status === 'error') {
      newEntries.push({
        id: `error-${a.subRunId}`,
        icon: '❌',
        color: 'text-red-400',
        text: `${a.role.replace('_', ' ')} failed: ${(a.error ?? '').slice(0, 80)}`,
        detail: a.recovery,
        timestamp: a.completedAt ?? a.spawnedAt,
      })
    }
  }

  for (const s of searches) {
    newEntries.push({
      id: `search-start-${s.searchId}`,
      icon: '🔍',
      color: 'text-violet-400',
      text: `Background search: "${s.query}"`,
      timestamp: s.startedAt,
    })
    if (s.status === 'complete') {
      newEntries.push({
        id: `search-done-${s.searchId}`,
        icon: '📋',
        color: 'text-teal-400',
        text: `Research complete: ${(s.summary ?? '').slice(0, 100)}`,
        detail: s.sources?.slice(0, 2).join(', '),
        timestamp: s.completedAt ?? s.startedAt,
      })
    }
  }

  feedRef.current = newEntries
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
    .slice(-50)

  return feedRef.current
}

// ── Main Panel ─────────────────────────────────────────────────────────────

interface SubAgentPanelProps {
  /** The current active parent run ID */
  runId: string | null
  /** Optional CSS class for the outer container */
  className?: string
}

export function SubAgentPanel({ runId, className = '' }: SubAgentPanelProps): React.ReactElement | null {
  const { subAgentsByRun, searchesByRun, orchestratorPlans } = useSubAgentStore()
  const [activeTab, setActiveTab] = useState<'dashboard' | 'feed' | 'research'>('dashboard')
  const feedEndRef = useRef<HTMLDivElement>(null)

  const agents: SubAgentRecord[] = runId ? (subAgentsByRun[runId] ?? []) : []
  const searches: SearchRecord[] = runId
    ? [...(searchesByRun[runId] ?? []), ...(searchesByRun['global'] ?? [])]
    : searchesByRun['global'] ?? []

  // Find orchestrator plan for this run
  const orchPlan = Object.values(orchestratorPlans).find((p) => p.parentRunId === runId)

  const feedEntries = useFeed(agents, searches)

  const runningAgents = agents.filter((a) => a.status === 'running')
  const completedAgents = agents.filter((a) => a.status === 'complete')
  const failedAgents = agents.filter((a) => a.status === 'error')

  // Auto-scroll feed
  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [feedEntries.length])

  // Don't render if nothing is happening
  if (agents.length === 0 && searches.length === 0 && !orchPlan) return null

  return (
    <div className={`flex flex-col bg-zinc-900/80 border border-zinc-700/50 rounded-xl overflow-hidden ${className}`}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-zinc-700/50 bg-zinc-900">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-zinc-200">Sub-Agents</span>
          {runningAgents.length > 0 && (
            <span className="text-xs bg-yellow-500/20 text-yellow-300 border border-yellow-500/30 px-2 py-0.5 rounded-full animate-pulse">
              {runningAgents.length} active
            </span>
          )}
        </div>
        {/* Stats */}
        <div className="flex items-center gap-3 text-xs text-zinc-500">
          <span className="text-orange-400">🤖 {agents.length}</span>
          <span className="text-green-400">✅ {completedAgents.length}</span>
          <span className="text-red-400">❌ {failedAgents.length}</span>
          <span className="text-violet-400">🔍 {searches.length}</span>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-zinc-700/50">
        {(['dashboard', 'feed', 'research'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-1.5 text-xs font-medium transition-colors capitalize ${
              activeTab === tab
                ? 'text-yellow-400 border-b-2 border-yellow-400 bg-zinc-800/40'
                : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto max-h-80 p-3">

        {/* Dashboard tab */}
        {activeTab === 'dashboard' && (
          <div className="space-y-1">
            {/* Orchestrator plan */}
            {orchPlan && (
              <div className="mb-3 p-2 bg-zinc-800/40 rounded-lg border border-zinc-700/50">
                <p className="text-xs font-medium text-zinc-300 mb-1">
                  Orchestrator Plan — {orchPlan.stages} stage(s)
                </p>
                <div className="h-1.5 bg-zinc-700 rounded-full overflow-hidden mb-1">
                  <div
                    className="h-full bg-yellow-500 transition-all"
                    style={{
                      width: `${orchPlan.stages > 0 ? (orchPlan.currentStage / orchPlan.stages) * 100 : 0}%`
                    }}
                  />
                </div>
                <p className="text-xs text-zinc-500">
                  Stage {orchPlan.currentStage}/{orchPlan.stages} ·
                  {orchPlan.stepsCompleted} completed ·
                  {orchPlan.stepsFailed} failed
                </p>
              </div>
            )}

            {agents.length === 0 ? (
              <p className="text-xs text-zinc-600 text-center py-4">No sub-agents yet</p>
            ) : (
              agents.map((agent) => <AgentRow key={agent.subRunId} agent={agent} />)
            )}
          </div>
        )}

        {/* Feed tab */}
        {activeTab === 'feed' && (
          <div className="space-y-1">
            {feedEntries.length === 0 ? (
              <p className="text-xs text-zinc-600 text-center py-4">No activity yet</p>
            ) : (
              feedEntries.map((entry) => (
                <div key={entry.id} className="flex gap-2 items-start py-1">
                  <span className="text-sm shrink-0 mt-0.5">{entry.icon}</span>
                  <div className="flex-1 min-w-0">
                    <p className={`text-xs leading-relaxed ${entry.color}`}>{entry.text}</p>
                    {entry.detail && (
                      <p className="text-xs text-zinc-600 truncate">{entry.detail}</p>
                    )}
                  </div>
                  <span className="text-xs text-zinc-600 shrink-0">
                    {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                </div>
              ))
            )}
            <div ref={feedEndRef} />
          </div>
        )}

        {/* Research tab */}
        {activeTab === 'research' && (
          <div className="space-y-1">
            {searches.length === 0 ? (
              <p className="text-xs text-zinc-600 text-center py-4">No background searches</p>
            ) : (
              searches.map((search) => <SearchRow key={search.searchId} search={search} />)
            )}
          </div>
        )}
      </div>
    </div>
  )
}

export default SubAgentPanel
