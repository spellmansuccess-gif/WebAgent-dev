import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Bot, Plus, Play, Trash2, Key,
  Clock, CheckCircle, XCircle, Loader, StopCircle,
  AlertTriangle, Check, ListChecks, Brain,
  Star, Search, Download, Copy, ChevronDown, ChevronUp,
  Pause, FileText, BarChart2, BookOpen, MessageSquare
} from 'lucide-react'
import { useAgentStore } from '../../store/agent.store'
import type { AgentConfig, AgentRun, BrowserStep, TaskMemory, ChatMessage } from '../../types/global'
import { cn, formatDate } from '../../lib/utils'
import { AGENT_TEMPLATES } from '../../data/agent-templates'
import { StepIcon } from '../common/StepIcon'

const AGENT_TYPES = [
  { value: 'general',    label: 'General Purpose',        color: 'text-accent-cyan' },
  { value: 'researcher', label: 'Web Researcher',         color: 'text-accent-blue' },
  { value: 'coder',      label: 'Code Assistant',         color: 'text-accent-purple' },
  { value: 'workflow',   label: 'Workflow Orchestrator',  color: 'text-warning' },
  { value: 'browser',   label: 'Browser Agent',          color: 'text-blue-400' },
  { value: 'desktop',   label: 'Desktop Agent',          color: 'text-violet-400' },
] as const

const CAPABILITIES = [
  'Web Search', 'Code Execution', 'File Access', 'API Calls',
  'Data Analysis', 'Text Summarization', 'Image Analysis', 'Chain Agents'
]

// Step type to filter group mapping
const STEP_GROUP_MAP: Record<string, string> = {
  navigate: 'navigation',
  click: 'interaction', left_click: 'interaction', right_click: 'interaction', double_click: 'interaction',
  fill_field: 'interaction', click_element: 'interaction', type: 'interaction', key: 'interaction',
  scroll: 'interaction', wait_for: 'interaction', handle_popup: 'interaction',
  code_editor_write: 'code', code_editor_replace_lines: 'code', code_editor_read: 'code',
  run_code: 'code', capture_console: 'code', capture_test_output: 'code',
  append_memory: 'memory', mark_step_done: 'memory', memory_update: 'memory',
  extract_content: 'code',
  run_desktop_action: 'interaction',
  take_desktop_screenshot: 'visual',
  ask_general_agent: 'thinking',
  read_shared_memory: 'memory', write_shared_memory: 'memory', get_shared_memory: 'memory',
}

function simpleDiffLines(before: string, after: string): Array<{ value: string; added?: boolean; removed?: boolean }> {
  const aLines = before.split('\n')
  const bLines = after.split('\n')
  const result: Array<{ value: string; added?: boolean; removed?: boolean }> = []
  const maxLen = Math.max(aLines.length, bLines.length)
  for (let i = 0; i < maxLen; i++) {
    const a = aLines[i]
    const b = bLines[i]
    if (a === b) {
      if (a !== undefined) result.push({ value: a })
    } else {
      if (a !== undefined) result.push({ value: a, removed: true })
      if (b !== undefined) result.push({ value: b, added: true })
    }
  }
  return result
}

function AgentBadge({ type }: { type: AgentConfig['type'] }): React.JSX.Element {
  const t = AGENT_TYPES.find((a) => a.value === type)
  return (
    <span className={cn('text-xxs font-medium uppercase tracking-wider', t?.color ?? 'text-text-tertiary')}>
      {t?.label ?? type}
    </span>
  )
}


function RunHistoryItem({
  run,
  onDelete,
  onRetry,
  onTogglePin,
  onExport,
  compareSelection,
  onToggleCompare,
}: {
  run: AgentRun
  onDelete: (id: string) => void
  onRetry?: (input: string) => void
  onTogglePin?: (id: string, pinned: number) => void
  onExport?: (id: string, fmt: 'json' | 'md') => void
  compareSelection: string[]
  onToggleCompare: (id: string) => void
}): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const [showExportMenu, setShowExportMenu] = useState(false)

  const statusIcon = run.status === 'completed'
    ? <CheckCircle className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
    : run.status === 'error'
      ? <XCircle className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />
      : run.status === 'cancelled'
        ? <XCircle className="w-3.5 h-3.5 text-text-tertiary flex-shrink-0" />
        : <Loader className="w-3.5 h-3.5 text-accent-cyan flex-shrink-0 animate-spin" />

  const isSelected = compareSelection.includes(run.id)

  return (
    <div className={cn(
      'rounded-md border bg-bg-tertiary overflow-hidden group',
      isSelected ? 'border-amber-500/50' : 'border-border-default'
    )}>
      <button
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-start gap-2 px-3 py-2.5 text-left hover:bg-bg-secondary/50 transition-colors no-drag-region"
      >
        {/* Compare checkbox */}
        <div
          onClick={(e) => { e.stopPropagation(); onToggleCompare(run.id) }}
          className={cn(
            'w-3.5 h-3.5 mt-0.5 rounded border flex-shrink-0 flex items-center justify-center cursor-pointer opacity-0 group-hover:opacity-100 transition-all',
            isSelected ? 'border-amber-500 bg-amber-500/20 opacity-100' : 'border-zinc-600'
          )}
        >
          {isSelected && <Check className="w-2.5 h-2.5 text-amber-400" />}
        </div>

        <div className="mt-0.5">{statusIcon}</div>
        <div className="flex-1 min-w-0">
          <p className="text-xs text-text-primary truncate">{run.input}</p>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-xxs text-text-tertiary flex items-center gap-1">
              <Clock className="w-2.5 h-2.5" />
              {formatDate(run.created_at)}
            </span>
            {run.status === 'completed' && run.tokens_output > 0 && (
              <span className="text-xxs text-text-tertiary">
                {run.tokens_input + run.tokens_output} tok · {(run.latency_ms / 1000).toFixed(1)}s
              </span>
            )}
          </div>
        </div>

        {/* Action buttons (shown on hover) */}
        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-all flex-shrink-0">
          {/* Pin */}
          <button
            onClick={(e) => { e.stopPropagation(); onTogglePin?.(run.id, run.pinned ?? 0) }}
            className={cn('p-0.5 rounded transition-colors', run.pinned ? 'text-yellow-400' : 'text-text-tertiary hover:text-yellow-400')}
            title={run.pinned ? 'Unpin' : 'Pin'}
          >
            <Star className="w-3 h-3" fill={run.pinned ? 'currentColor' : 'none'} />
          </button>
          {/* Retry */}
          {onRetry && (
            <button
              onClick={(e) => { e.stopPropagation(); onRetry(run.input) }}
              className="p-0.5 rounded text-text-tertiary hover:text-accent-cyan transition-colors"
              title="Retry this task"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}
          {/* Export */}
          {onExport && (
            <div className="relative">
              <button
                onClick={(e) => { e.stopPropagation(); setShowExportMenu(v => !v) }}
                className="p-0.5 rounded text-text-tertiary hover:text-accent-cyan transition-colors"
                title="Export"
              >
                <Download className="w-3 h-3" />
              </button>
              {showExportMenu && (
                <div className="absolute right-0 top-5 z-50 bg-bg-secondary border border-border-default rounded shadow-lg w-36">
                  <button
                    onClick={(e) => { e.stopPropagation(); onExport(run.id, 'md'); setShowExportMenu(false) }}
                    className="w-full text-left px-3 py-1.5 text-xs text-text-secondary hover:bg-bg-tertiary"
                  >
                    Export as Markdown
                  </button>
                  <button
                    onClick={(e) => { e.stopPropagation(); onExport(run.id, 'json'); setShowExportMenu(false) }}
                    className="w-full text-left px-3 py-1.5 text-xs text-text-secondary hover:bg-bg-tertiary"
                  >
                    Export as JSON
                  </button>
                </div>
              )}
            </div>
          )}
          {/* Delete */}
          <button
            onClick={(e) => { e.stopPropagation(); onDelete(run.id) }}
            className="p-0.5 rounded text-text-tertiary hover:text-danger transition-all"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </button>
      {expanded && (
        <div className="border-t border-border-default px-3 py-2 space-y-1.5">
          {run.output && (
            <pre className="text-xs font-mono text-text-secondary whitespace-pre-wrap leading-relaxed selectable max-h-48 overflow-y-auto">
              {run.output}
            </pre>
          )}
          {run.error && (
            <p className="text-xs text-red-400 font-mono">{run.error}</p>
          )}
          {/* Failure analysis (#15) */}
          {run.status === 'error' && run.failure_summary && (
            <div className="mt-2 p-2 bg-amber-950 border border-amber-700 rounded text-amber-300 text-xs">
              🔍 {run.failure_summary}
            </div>
          )}
        </div>
      )}
    </div>
  )
}


function StepLogItem({ step }: { step: BrowserStep }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)

  if (step.type === 'screenshot') return <></>

  if (step.type === 'user_message') {
    return (
      <div className="flex justify-end py-1">
        <div className="bg-amber-900/40 border border-amber-700/50 text-amber-200 rounded-lg px-3 py-1.5 text-xs max-w-xs">
          {String(step.data)}
        </div>
      </div>
    )
  }

  if (step.type === 'agent_reply') {
    return (
      <div className="flex justify-start py-1">
        <div className="bg-bg-tertiary border border-border-default text-text-secondary rounded-lg px-3 py-1.5 text-xs max-w-xs leading-relaxed">
          {String(step.data)}
        </div>
      </div>
    )
  }

  // Code diff view (#12)
  const isCodeWrite = step.type === 'code_editor_write' || step.type === 'code_editor_replace_lines'
  const codeData = step.data as Record<string, string> | null

  const dataStr = typeof step.data === 'string'
    ? step.data
    : JSON.stringify(step.data)
  const previewLimit = (step.type === 'thinking' || step.type === 'thinking_delta') ? 200 : 60
  const preview = dataStr.length > previewLimit ? dataStr.slice(0, previewLimit) + '…' : dataStr

  return (
    <div
      className="flex items-start gap-1.5 py-1 border-b border-border-default/40 last:border-0 cursor-pointer"
      onClick={() => setExpanded(v => !v)}
    >
      <StepIcon type={step.type} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1">
          <span className="text-xxs font-medium text-text-secondary uppercase tracking-wide">{step.type}</span>
          <span className="ml-auto text-text-tertiary flex-shrink-0">
            {expanded ? <ChevronUp className="w-2.5 h-2.5" /> : <ChevronDown className="w-2.5 h-2.5" />}
          </span>
        </div>
        {preview && !expanded && (
          <p className="text-xxs text-text-tertiary truncate mt-0.5">{preview}</p>
        )}
        {/* Expanded detail (#11) */}
        {expanded && !isCodeWrite && (
          <pre className="mt-1 ml-0 text-xs text-zinc-400 bg-zinc-900 rounded p-2 overflow-x-auto max-h-40 whitespace-pre-wrap">
            {typeof step.data === 'string' ? step.data : JSON.stringify(step.data, null, 2)}
          </pre>
        )}
        {/* Code diff view (#12) */}
        {expanded && isCodeWrite && codeData && typeof codeData === 'object' && 'before' in codeData && 'after' in codeData && (
          <div className="font-mono text-xs mt-1 ml-0 max-h-40 overflow-y-auto rounded border border-border-default/40">
            {simpleDiffLines(codeData.before ?? '', codeData.after ?? '').map((line, i) => (
              <div
                key={i}
                className={cn(
                  'px-1',
                  line.added ? 'text-green-400 bg-green-950' :
                  line.removed ? 'text-red-400 bg-red-950' :
                  'text-zinc-500'
                )}
              >
                {line.added ? '+' : line.removed ? '-' : ' '} {line.value}
              </div>
            ))}
          </div>
        )}
        {expanded && isCodeWrite && typeof step.data === 'object' && !('before' in (step.data as Record<string, unknown>)) && (
          <pre className="mt-1 text-xs text-zinc-400 bg-zinc-900 rounded p-2 overflow-x-auto max-h-40 whitespace-pre-wrap">
            {JSON.stringify(step.data, null, 2)}
          </pre>
        )}
      </div>
    </div>
  )
}

// Compare modal (#20)
function CompareModal({
  runs,
  onClose,
}: {
  runs: [AgentRun, AgentRun]
  onClose: () => void
}): React.JSX.Element {
  const [a, b] = runs
  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-bg-secondary border border-border-default rounded-xl shadow-2xl w-full max-w-3xl max-h-[80vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-border-default">
          <span className="text-sm font-semibold text-text-primary">Run Comparison</span>
          <button onClick={onClose} className="text-text-tertiary hover:text-text-primary text-xs no-drag-region">✕</button>
        </div>
        <div className="grid grid-cols-2 gap-0 divide-x divide-border-default">
          {[a, b].map((run, idx) => (
            <div key={idx} className="p-4 space-y-2">
              <p className="text-xxs font-semibold text-text-tertiary uppercase tracking-wide">{idx === 0 ? 'Run A' : 'Run B'}</p>
              <p className="text-xs text-text-secondary">{formatDate(run.created_at)}</p>
              <p className="text-xs text-text-primary truncate"><span className="text-text-tertiary">Task: </span>{run.input}</p>
              <div className="flex items-center gap-1.5">
                <span className="text-xxs text-text-tertiary">Status:</span>
                <span className={cn('text-xxs font-semibold',
                  run.status === 'completed' ? 'text-emerald-400' :
                  run.status === 'error' ? 'text-red-400' : 'text-text-tertiary'
                )}>
                  {run.status === 'completed' ? '✓ completed' : run.status === 'error' ? '✗ error' : run.status}
                </span>
              </div>
              <p className="text-xxs text-text-secondary">Tokens: {run.tokens_input + run.tokens_output}</p>
              <p className="text-xxs text-text-secondary">Latency: {(run.latency_ms / 1000).toFixed(1)}s</p>
              {run.output && (
                <pre className="text-xs text-text-tertiary bg-bg-tertiary rounded p-2 max-h-32 overflow-y-auto whitespace-pre-wrap">
                  {run.output.slice(0, 500)}
                </pre>
              )}
              {run.error && <p className="text-xs text-red-400">{run.error}</p>}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function AgentPage(): React.JSX.Element {
  const {
    agents, selectedAgentId, loading,
    setAgents, setSelectedAgentId, setLoading, addAgent, removeAgent, updateAgent,
    runs, isRunning, streamingOutput, currentRunId,
    setRuns, setIsRunning, appendStreamChunk, clearStream, setCurrentRunId, removeRun, updateRun,
    steps, screenshots, currentScreenshot, currentUrl,
    addStep, clearSteps, addScreenshot, setCurrentScreenshot, setCurrentUrl,
    currentPlan, taskMemory, humanNeeded,
    setCurrentPlan, setTaskMemory, setHumanNeeded,
    taskQueue, enqueueTask, dequeueTask, clearQueue,
    liveTokens, resetLiveTokens,
    breakpoints, toggleBreakpoint,
  } = useAgentStore()

  const [runInput, setRunInput] = useState('')
  const [userMsg, setUserMsg] = useState('')
  const [activeTab, setActiveTab] = useState<'run' | 'chat' | 'history' | 'lessons'>('run')
  const [hasApiKey, setHasApiKey] = useState(false)
  const [showApiKeyInput, setShowApiKeyInput] = useState(false)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [runStats, setRunStats] = useState<{ tokensIn: number; tokensOut: number; latency: number } | null>(null)
  const [urlInput, setUrlInput] = useState('')
  const outputRef = useRef<HTMLPreElement>(null)
  const stepLogRef = useRef<HTMLDivElement>(null)
  const runInputRef = useRef<HTMLTextAreaElement>(null)

  // Stable refs so IPC listener effects don't need currentRunId/selected in deps
  const currentRunIdRef = useRef<string | null>(null)
  const selectedRef = useRef<AgentConfig | null>(null)
  const handleRunRef = useRef<((input?: string) => Promise<void>) | null>(null)

  // Chat state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [chatInput, setChatInput] = useState('')
  const [isChatting, setIsChatting] = useState(false)
  const [chatRunId, setChatRunId] = useState<string | null>(null)
  const [chatTokens, setChatTokens] = useState<{in: number; out: number} | null>(null)
  const chatEndRef = useRef<HTMLDivElement>(null)

  const [form, setForm] = useState({
    name: '', type: 'general' as AgentConfig['type'], system_prompt: '', capabilities: [] as string[],
    browserType: 'chromium' as 'chromium' | 'chrome' | 'firefox' | 'chrome-cdp'
  })

  // #1 Task variables
  const [taskVars, setTaskVars] = useState<Record<string, string>>({})
  const detectedVars = useMemo(() => {
    const matches = [...runInput.matchAll(/\{\{(\w+)\}\}/g)]
    return [...new Set(matches.map(m => m[1]))]
  }, [runInput])

  // #5 History search
  const [historySearch, setHistorySearch] = useState('')

  // #9 Token budget
  const [tokenBudget, setTokenBudget] = useState<number | null>(null)

  // #14 Step filter
  const [activeStepFilters, setActiveStepFilters] = useState<Set<string>>(new Set(['navigation', 'interaction', 'code', 'memory']))

  // #17 Lessons
  const [lessons, setLessons] = useState<string[]>([])

  // #20 Compare
  const [compareSelection, setCompareSelection] = useState<string[]>([])
  const [showCompareModal, setShowCompareModal] = useState(false)

  // #8 Timeout + elapsed timer
  const [timeoutMinutes, setTimeoutMinutes] = useState<number | null>(null)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)

  const [sharedMem, setSharedMem] = useState<Record<string, string>>({})
  const [showSharedMem, setShowSharedMem] = useState(false)

  const selected = agents.find((a) => a.id === selectedAgentId) ?? null
  const isVisualAgent = selected?.type === 'browser' || selected?.type === 'desktop'
  // Keep refs current every render so callbacks always see latest values
  currentRunIdRef.current = currentRunId
  selectedRef.current = selected
  handleRunRef.current = handleRun

  // Sorted runs (#4 pinning)
  const sortedRuns = useMemo(() =>
    [...runs].sort((a, b) => (b.pinned ?? 0) - (a.pinned ?? 0) || new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
    [runs]
  )

  // Filtered runs (#5 search)
  const filteredRuns = useMemo(() => {
    if (!historySearch.trim()) return sortedRuns
    const q = historySearch.toLowerCase()
    return sortedRuns.filter(r =>
      r.input.toLowerCase().includes(q) || r.output.toLowerCase().includes(q)
    )
  }, [sortedRuns, historySearch])

  // #16 Analytics
  const stats = useMemo(() => {
    if (!runs.length) return null
    const done = runs.filter(r => r.status === 'completed')
    const failed = runs.filter(r => r.status === 'error')
    return {
      total: runs.length,
      successRate: Math.round((done.length / runs.length) * 100),
      avgLatency: Math.round(done.reduce((s, r) => s + r.latency_ms, 0) / (done.length || 1)),
      avgTokens: Math.round(runs.reduce((s, r) => s + r.tokens_input + r.tokens_output, 0) / runs.length),
      errorCount: failed.length,
    }
  }, [runs])

  // Filtered steps (#14)
  const visibleSteps = useMemo(() => {
    const filtered = steps.filter(s => {
      if (s.type === 'screenshot') return false
      const group = STEP_GROUP_MAP[s.type]
      if (!group) return true // unknown types always shown
      return activeStepFilters.has(group)
    })
    return filtered.slice(-12)
  }, [steps, activeStepFilters])

  // #8 Elapsed timer
  useEffect(() => {
    if (!isRunning) {
      setElapsedSeconds(0)
      return
    }
    const interval = setInterval(() => {
      setElapsedSeconds(s => s + 1)
    }, 1000)
    return () => clearInterval(interval)
  }, [isRunning])

  // Load agents
  useEffect(() => {
    async function load() {
      setLoading(true)
      try {
        const data = await window.api.getAgentConfigs()
        setAgents(data)
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  // Load API key status
  useEffect(() => {
    window.api.getSettings().then((s) => setHasApiKey(!!s.anthropicApiKey))
  }, [])

  // Sync form when selection changes
  useEffect(() => {
    if (selected) {
      setForm({
        name: selected.name,
        type: selected.type,
        system_prompt: selected.system_prompt ?? '',
        capabilities: JSON.parse(selected.capabilities || '[]'),
        browserType: (selected.browser_type ?? 'chromium') as 'chromium' | 'chrome' | 'firefox' | 'chrome-cdp'
      })
    } else {
      setForm({ name: '', type: 'general', system_prompt: '', capabilities: [], browserType: 'chromium' })
    }
    clearStream()
    clearSteps()
    setCurrentScreenshot('')
    setCurrentUrl('')
    setRunInput('')
    setRunStats(null)
    setChatMessages([])
    setTaskVars({})
    setCompareSelection([])
  }, [selectedAgentId])

  // Load run history when agent changes
  useEffect(() => {
    if (selectedAgentId) {
      window.api.getRuns(selectedAgentId).then(setRuns).catch(err => console.error('[AgentPage] getRuns failed:', err))
    } else {
      setRuns([])
    }
  }, [selectedAgentId])

  // #17 Load lessons
  useEffect(() => {
    if (activeTab === 'lessons') {
      window.api.getSettings().then(s => setLessons(s.learnedLessons ?? []))
    }
  }, [activeTab])

  // Text agent streaming listeners — registered once per isVisualAgent change.
  // Reads currentRunIdRef/selectedRef/handleRunRef at event-fire time to avoid stale closures
  // and prevent the listener teardown/re-registration loop that happened on every run start/end.
  useEffect(() => {
    if (isVisualAgent) return
    window.api.onRunChunk(({ runId, text }) => {
      if (runId === currentRunIdRef.current) appendStreamChunk(text)
    })
    window.api.onRunComplete(({ runId, tokensIn, tokensOut, latency }) => {
      if (runId !== currentRunIdRef.current) return
      currentRunIdRef.current = null
      setIsRunning(false)
      setRunStats({ tokensIn, tokensOut, latency })
      setCurrentRunId(null)
      resetLiveTokens()
      if (selectedRef.current) window.api.getRuns(selectedRef.current.id).then(setRuns)
      const next = dequeueTask()
      if (next) setTimeout(() => { setRunInput(next); handleRunRef.current?.(next) }, 100)
    })
    window.api.onRunError(({ runId, error }) => {
      if (runId !== currentRunIdRef.current) return
      currentRunIdRef.current = null
      setIsRunning(false)
      setCurrentRunId(null)
      appendStreamChunk(`\n\n[Error: ${error}]`)
      if (selectedRef.current) window.api.getRuns(selectedRef.current.id).then(setRuns).catch(err => console.error('[AgentPage] getRuns failed:', err))
    })
    return () => { window.api.offRunListeners() }
  }, [isVisualAgent])

  // Visual agent event listeners — registered once per isVisualAgent change.
  // Uses refs for currentRunId/selected/handleRun to prevent listener churn on every run lifecycle event.
  useEffect(() => {
    window.api.onAgentStep((step) => {
      if (step.runId !== currentRunIdRef.current) return
      addStep(step as BrowserStep)
      if (step.type === 'screenshot') {
        setCurrentScreenshot(step.data as string)
        addScreenshot(step.data as string)
      }
      if (step.type === 'memory_update') setTaskMemory(step.data as TaskMemory)
    })
    window.api.onAgentTaskComplete(({ runId, tokensIn, tokensOut, latency }) => {
      if (runId !== currentRunIdRef.current) return
      currentRunIdRef.current = null
      setIsRunning(false)
      setRunStats({ tokensIn, tokensOut, latency })
      setCurrentRunId(null)
      resetLiveTokens()
      if (selectedRef.current) window.api.getRuns(selectedRef.current.id).then(setRuns)
      const next = dequeueTask()
      if (next) setTimeout(() => { setRunInput(next); handleRunRef.current?.(next) }, 100)
    })
    window.api.onAgentTaskError(({ runId, error }) => {
      if (runId !== currentRunIdRef.current) return
      currentRunIdRef.current = null
      setIsRunning(false)
      setCurrentRunId(null)
      addStep({ runId, type: 'thinking', data: `Error: ${error}` })
      if (selectedRef.current) window.api.getRuns(selectedRef.current.id).then(setRuns).catch(err => console.error('[AgentPage] getRuns failed:', err))
    })
    window.api.onUrlChange(({ url }) => {
      setCurrentUrl(url)
      setUrlInput(url)
    })
    window.api.onAgentPlanUpdate(({ runId, plan }) => {
      if (runId !== currentRunIdRef.current) return
      setCurrentPlan(plan)
    })
    window.api.onAgentHumanNeeded(({ runId, reason }) => {
      if (runId !== currentRunIdRef.current) return
      setHumanNeeded({ reason })
    })
    window.api.onTokenUpdate(({ runId, tokensIn, tokensOut }) => {
      if (runId !== currentRunIdRef.current) return
      useAgentStore.setState({ liveTokens: { tokensIn, tokensOut } })
    })
    return () => { window.api.offVisualAgentListeners() }
  }, [isVisualAgent])

  // Auto-scroll text output
  useEffect(() => {
    if (isRunning && outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight
    }
  }, [streamingOutput, isRunning])

  // Auto-scroll step log
  useEffect(() => {
    if (stepLogRef.current) {
      stepLogRef.current.scrollTop = stepLogRef.current.scrollHeight
    }
  }, [steps.length])

  // Refresh shared memory whenever steps change
  useEffect(() => {
    if (steps.length > 0) {
      window.api.getCollaborationMemory().then(setSharedMem).catch(() => {})
    }
  }, [steps.length])

  // Sync URL input with currentUrl
  useEffect(() => {
    setUrlInput(currentUrl)
  }, [currentUrl])

  // Sync breakpoints to main process when plan changes
  useEffect(() => {
    if (currentRunId && currentPlan) {
      window.api.setBreakpoints(currentRunId, breakpoints)
    }
  }, [breakpoints, currentRunId])

  // Chat listener useEffect
  useEffect(() => {
    if (!chatRunId) return () => { window.api.offChatListeners() }
    window.api.onChatChunk((chunk, runId) => {
      if (runId !== chatRunId) return
      setChatMessages(prev => prev.map(m => m.streaming ? { ...m, content: m.content + chunk } : m))
    })
    window.api.onChatComplete((tokens, runId) => {
      if (runId !== chatRunId) return
      setChatMessages(prev => prev.map(m => m.streaming ? { ...m, streaming: false } : m))
      setChatTokens(tokens)
      setIsChatting(false)
      setChatRunId(null)
    })
    window.api.onChatError((error, runId) => {
      if (runId !== chatRunId) return
      setChatMessages(prev => prev.map(m => m.streaming ? { ...m, content: `Error: ${error}`, streaming: false } : m))
      setIsChatting(false)
      setChatRunId(null)
    })
    return () => { window.api.offChatListeners() }
  }, [chatRunId])

  // Auto-scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [chatMessages.length])

  async function handleSave() {
    if (!form.name.trim()) return
    const payload = { ...form, capabilities: JSON.stringify(form.capabilities), browser_type: form.browserType }
    if (selected) {
      await window.api.updateAgentConfig(selected.id, payload)
      updateAgent(selected.id, { ...payload, browser_type: form.browserType })
    } else {
      const id = await window.api.createAgentConfig(payload)
      addAgent({ id, ...payload, browser_type: form.browserType, created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      setSelectedAgentId(id)
    }
  }

  async function handleDelete(id: string) {
    await window.api.deleteAgentConfig(id)
    removeAgent(id)
    if (selectedAgentId === id) setSelectedAgentId(null)
  }

  function toggleCapability(cap: string) {
    setForm((f) => ({
      ...f,
      capabilities: f.capabilities.includes(cap)
        ? f.capabilities.filter((c) => c !== cap)
        : [...f.capabilities, cap]
    }))
  }

  // #1 Resolve task variables before running
  function resolveTask(task: string): string {
    let resolved = task
    for (const [key, val] of Object.entries(taskVars)) {
      resolved = resolved.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), val)
    }
    return resolved
  }

  async function handleRun(overrideInput?: string) {
    const rawInput = overrideInput ?? runInput
    if (!rawInput.trim() || !selected || isRunning) return

    // #22 Multi-URL batch detection
    const lines = rawInput.split(/[\n,]/).map(l => l.trim()).filter(l => l.startsWith('http'))
    if (lines.length > 1 && !overrideInput) {
      // Enqueue all but first
      lines.slice(1).forEach(url => enqueueTask(url))
      // Run first
    }

    const resolvedInput = resolveTask(rawInput)
    clearStream()
    clearSteps()
    setCurrentScreenshot('')
    setRunStats(null)
    setIsRunning(true)
    setActiveTab('run')

    // #9 token budget — reset live tokens
    resetLiveTokens()

    let runId: string
    if (selected.type === 'browser') {
      runId = await window.api.runBrowserTask(
        selected.id, selected.name, selected.system_prompt ?? '', resolvedInput,
        form.browserType,
        timeoutMinutes ?? undefined
      )
    } else if (selected.type === 'desktop') {
      runId = await window.api.runDesktopTask(selected.id, selected.name, selected.system_prompt ?? '', resolvedInput)
    } else {
      const caps = JSON.parse(selected.capabilities || '[]') as string[]
      runId = await window.api.runAgent(selected.id, selected.name, selected.system_prompt ?? '', caps, resolvedInput)
    }
    // Update the ref immediately — IPC events can arrive before the React re-render
    // that would normally sync currentRunIdRef.current from the render body.
    currentRunIdRef.current = runId
    setCurrentRunId(runId)
  }

  async function handleSendUserMessage() {
    const msg = userMsg.trim()
    if (!msg || !isRunning) return
    setUserMsg('')
    await window.api.sendUserMessage(msg)
  }

  async function handleCancel() {
    clearQueue()
    if (selected?.type === 'browser') await window.api.cancelBrowserTask()
    else if (selected?.type === 'desktop') await window.api.cancelDesktopTask()
    else await window.api.cancelRun()
  }

  async function handleSaveApiKey() {
    if (!apiKeyInput.trim()) return
    await window.api.saveSettings({ anthropicApiKey: apiKeyInput.trim() })
    setHasApiKey(true)
    setShowApiKeyInput(false)
    setApiKeyInput('')
  }

  async function handleDeleteRun(id: string) {
    await window.api.deleteRun(id)
    removeRun(id)
  }

  async function handleTogglePin(runId: string, pinned: number) {
    await window.api.togglePin(runId, pinned)
    updateRun(runId, { pinned: pinned ? 0 : 1 })
  }

  async function handleExportRun(runId: string, fmt: 'json' | 'md') {
    await window.api.exportRun(runId, fmt)
  }

  function handleRetry(input: string) {
    setActiveTab('run')
    setRunInput(input)
    setTimeout(() => runInputRef.current?.focus(), 50)
  }

  function handleToggleCompare(id: string) {
    setCompareSelection(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : prev.length < 2 ? [...prev, id] : [prev[1], id]
    )
  }

  // #3 Clone agent
  async function handleClone(agent: AgentConfig) {
    await window.api.createAgentConfig({
      name: `${agent.name} (copy)`,
      type: agent.type,
      capabilities: agent.capabilities,
      system_prompt: agent.system_prompt ?? '',
      browser_type: agent.browser_type ?? 'chromium'
    })
    const fresh = await window.api.getAgentConfigs()
    setAgents(fresh)
  }

  // #17 Delete lesson
  async function handleDeleteLesson(idx: number) {
    const updated = lessons.filter((_, i) => i !== idx)
    setLessons(updated)
    await window.api.saveSettings({ learnedLessons: updated })
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      handleRun()
    }
  }

  async function handleSendChat() {
    if (!chatInput.trim() || isChatting) return
    const userChatMsg: ChatMessage = { id: crypto.randomUUID(), role: 'user', content: chatInput.trim() }
    const assistantMsg: ChatMessage = { id: crypto.randomUUID(), role: 'assistant', content: '', streaming: true }
    setChatMessages(prev => [...prev, userChatMsg, assistantMsg])
    setChatInput('')
    setIsChatting(true)
    const runId = crypto.randomUUID()
    setChatRunId(runId)
    const systemPrompt = selected
      ? `You are ${selected.name}. ${selected.system_prompt || ''}`
      : 'You are a helpful AI assistant.'
    const apiMessages = [...chatMessages, userChatMsg].map(m => ({ role: m.role, content: m.content }))
    await window.api.sendChat(systemPrompt, apiMessages, runId)
  }

  // #21 Apply template
  function applyTemplate(name: string) {
    const tmpl = AGENT_TEMPLATES.find(t => t.name === name)
    if (!tmpl) return
    setForm({ name: tmpl.name, type: tmpl.type, system_prompt: tmpl.system_prompt, capabilities: tmpl.capabilities })
  }

  const renderMarkdown = (text: string): React.ReactNode[] => {
    const parts: React.ReactNode[] = []
    const codeBlockRegex = /```(\w+)?\n?([\s\S]*?)```/g
    let lastIndex = 0
    let match
    let key = 0
    while ((match = codeBlockRegex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parts.push(<span key={key++} className="whitespace-pre-wrap">{text.slice(lastIndex, match.index)}</span>)
      }
      const lang = match[1] || ''
      const code = match[2]
      parts.push(
        <pre key={key++} className="bg-zinc-900 rounded p-3 my-2 overflow-x-auto border border-zinc-700">
          {lang && <div className="text-xs text-zinc-500 mb-1">{lang}</div>}
          <code className="text-amber-400 text-xs font-mono">{code}</code>
        </pre>
      )
      lastIndex = match.index + match[0].length
    }
    if (lastIndex < text.length) {
      parts.push(<span key={key++} className="whitespace-pre-wrap">{text.slice(lastIndex)}</span>)
    }
    return parts
  }

  const totalLiveTokens = liveTokens.tokensIn + liveTokens.tokensOut
  const tokenBudgetPercent = tokenBudget ? Math.min((totalLiveTokens / tokenBudget) * 100, 100) : 0
  const tokenBudgetColor = tokenBudgetPercent >= 100 ? 'bg-red-500' : tokenBudgetPercent >= 80 ? 'bg-yellow-500' : 'bg-emerald-500'

  const formatElapsed = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`

  return (
    <div className="flex h-full bg-bg-primary animate-fade-in">
      {/* Panel 1: Agent List */}
      <div className="w-60 bg-bg-secondary border-r border-border-default flex flex-col flex-shrink-0">
        <div className="p-3 border-b border-border-default flex items-center justify-between">
          <span className="text-xs font-semibold text-text-secondary uppercase tracking-wider">Agents</span>
          <button
            onClick={() => setSelectedAgentId(null)}
            className="w-6 h-6 flex items-center justify-center rounded text-text-tertiary hover:text-accent-cyan hover:bg-bg-tertiary transition-colors no-drag-region"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {loading && (
            <div className="flex items-center gap-1.5 py-8 justify-center">
              {[0,1,2].map((i) => (
                <span key={i} className="loading-dot w-1.5 h-1.5 rounded-full bg-accent-cyan block"
                  style={{ animationDelay: `${i * 0.16}s` }} />
              ))}
            </div>
          )}
          {!loading && agents.length === 0 && (
            <div className="py-12 flex flex-col items-center gap-2">
              <Bot className="w-8 h-8 text-text-tertiary" />
              <p className="text-xs text-text-tertiary text-center">No agents yet.<br/>Click + to create one.</p>
            </div>
          )}
          {agents.map((agent) => (
            <button
              key={agent.id}
              onClick={() => setSelectedAgentId(agent.id)}
              className={cn(
                'w-full flex items-start gap-2 px-3 py-2.5 rounded-md text-left transition-all group no-drag-region',
                selectedAgentId === agent.id
                  ? 'bg-amber-500/10 shadow-[inset_0_0_0_1px_rgba(34,211,238,0.15)]'
                  : 'hover:bg-bg-tertiary'
              )}
            >
              <Bot className={cn('w-4 h-4 mt-0.5 flex-shrink-0', selectedAgentId === agent.id ? 'text-accent-cyan' : 'text-text-tertiary')} />
              <div className="flex-1 min-w-0">
                <p className={cn('text-sm font-medium truncate', selectedAgentId === agent.id ? 'text-accent-cyan' : 'text-text-primary')}>
                  {agent.name}
                </p>
                <AgentBadge type={agent.type} />
              </div>
              {/* Clone button (#3) */}
              <button
                onClick={(e) => { e.stopPropagation(); handleClone(agent) }}
                className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-text-tertiary hover:text-accent-cyan transition-all"
                title="Clone agent"
              >
                <Copy className="w-3 h-3" />
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); handleDelete(agent.id) }}
                className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-text-tertiary hover:text-danger transition-all"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </button>
          ))}
        </div>
      </div>

      {/* Panel 2: Config Form */}
      <div className="flex-1 flex flex-col border-r border-border-default overflow-hidden">
        <div className="p-4 border-b border-border-default">
          <h2 className="text-sm font-semibold text-text-primary">
            {selected ? `Edit: ${selected.name}` : 'New Agent'}
          </h2>
          <p className="text-xs text-text-tertiary mt-0.5">Configure agent capabilities and behavior</p>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5 selectable">
          {/* #21 Template selector */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-text-secondary">Use Template</label>
            <select
              onChange={(e) => { if (e.target.value) applyTemplate(e.target.value); e.target.value = '' }}
              className="w-full bg-bg-tertiary border border-border-default rounded-md px-3 py-2 text-sm text-text-secondary focus:outline-none focus:border-accent-cyan transition-colors no-drag-region"
            >
              <option value="">Choose a template…</option>
              {AGENT_TEMPLATES.map(t => (
                <option key={t.name} value={t.name}>{t.name}</option>
              ))}
            </select>
          </div>

          {/* Name */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-text-secondary">Agent Name</label>
            <input
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="e.g. Research Bot"
              className="w-full bg-bg-tertiary border border-border-default rounded-md px-3 py-2 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan focus:ring-1 focus:ring-amber-500/30 transition-colors"
            />
          </div>

          {/* Type */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-text-secondary">Agent Type</label>
            <div className="grid grid-cols-2 gap-2">
              {AGENT_TYPES.map((t) => (
                <button
                  key={t.value}
                  onClick={() => setForm((f) => ({ ...f, type: t.value }))}
                  className={cn(
                    'px-3 py-2 rounded-md text-xs font-medium text-left transition-all border no-drag-region',
                    form.type === t.value
                      ? 'border-accent-cyan bg-amber-500/10 text-accent-cyan'
                      : 'border-border-default bg-bg-tertiary text-text-secondary hover:border-text-tertiary'
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* Browser Mode */}
          {form.type === 'browser' && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-text-secondary">Browser Mode</label>
              <div className="relative">
                <select
                  value={form.browserType}
                  onChange={(e) => setForm((f) => ({ ...f, browserType: e.target.value as typeof f.browserType }))}
                  className="w-full appearance-none bg-bg-tertiary border border-border-default rounded-md pl-3 pr-7 py-2 text-sm text-text-secondary focus:outline-none focus:border-accent-cyan transition-colors cursor-pointer"
                >
                  <option value="chromium">Chromium (isolated)</option>
                  <option value="chrome">Chrome (fresh)</option>
                  <option value="firefox">Firefox</option>
                  <option value="chrome-cdp">Chrome (your session)</option>
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 w-3 h-3 text-text-tertiary" />
              </div>
              {form.browserType === 'chrome-cdp' && (
                <p className="text-xxs text-accent-cyan">Agent will connect to your running Chrome session</p>
              )}
            </div>
          )}

          {/* System Prompt */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-text-secondary">System Prompt</label>
            <textarea
              value={form.system_prompt}
              onChange={(e) => setForm((f) => ({ ...f, system_prompt: e.target.value }))}
              placeholder="You are a helpful assistant that..."
              rows={4}
              className="w-full bg-bg-tertiary border border-border-default rounded-md px-3 py-2 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan focus:ring-1 focus:ring-amber-500/30 transition-colors resize-none font-mono"
            />
          </div>

          {/* Capabilities */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-text-secondary">Capabilities</label>
            <div className="flex flex-wrap gap-2">
              {CAPABILITIES.map((cap) => (
                <button
                  key={cap}
                  onClick={() => toggleCapability(cap)}
                  className={cn(
                    'px-2.5 py-1 rounded text-xs font-medium transition-all border no-drag-region',
                    form.capabilities.includes(cap)
                      ? 'bg-amber-500/15 border-amber-500/30 text-accent-cyan'
                      : 'bg-bg-tertiary border-border-default text-text-secondary hover:border-text-tertiary'
                  )}
                >
                  {cap}
                </button>
              ))}
            </div>
          </div>

          <button
            onClick={handleSave}
            disabled={!form.name.trim()}
            className="w-full py-2 rounded-md bg-accent-cyan text-bg-primary text-sm font-semibold hover:bg-amber-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors no-drag-region"
          >
            {selected ? 'Save Changes' : 'Create Agent'}
          </button>
        </div>
      </div>

      {/* Panel 3: Run / History — wider for visual agents */}
      <div className={cn(
        'flex flex-col bg-bg-primary flex-shrink-0 border-l border-border-default',
        isVisualAgent ? 'w-[600px]' : 'w-80'
      )}>
        {/* Panel header with tabs and API key */}
        <div className="p-3 border-b border-border-default space-y-2">
          <div className="flex items-center gap-2">
            <ChevronRight className="w-4 h-4 text-accent-cyan flex-shrink-0" />
            <div className="flex gap-1 flex-1 flex-wrap">
              {(['run', 'chat', 'history', 'lessons'] as const).map(tab => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={cn(
                    'px-2.5 py-1 rounded text-xs font-medium transition-colors no-drag-region capitalize',
                    activeTab === tab ? 'bg-amber-500/15 text-accent-cyan' : 'text-text-tertiary hover:text-text-secondary'
                  )}
                >
                  {tab === 'history' ? (
                    <>History {runs.length > 0 && <span className="ml-1 text-xxs opacity-60">{runs.length}</span>}</>
                  ) : tab === 'lessons' ? (
                    <><BookOpen className="w-3 h-3 inline mr-0.5" />Lessons</>
                  ) : tab}
                </button>
              ))}
            </div>
            <button
              onClick={() => setShowApiKeyInput((v) => !v)}
              className="flex items-center gap-1 px-2 py-1 rounded text-xs text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary transition-colors no-drag-region"
              title="Configure API key"
            >
              <Key className="w-3 h-3" />
              <span className={cn('w-1.5 h-1.5 rounded-full', hasApiKey ? 'bg-emerald-400' : 'bg-red-400')} />
            </button>
          </div>

          {/* API key sub-row */}
          {showApiKeyInput && (
            <div className="flex gap-1.5">
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleSaveApiKey() }}
                placeholder="sk-ant-api03-..."
                className="flex-1 bg-bg-tertiary border border-border-default rounded px-2 py-1 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan transition-colors font-mono"
              />
              <button
                onClick={handleSaveApiKey}
                disabled={!apiKeyInput.trim()}
                className="px-2.5 py-1 rounded bg-accent-cyan text-bg-primary text-xs font-semibold disabled:opacity-40 hover:bg-amber-300 transition-colors no-drag-region"
              >
                Save
              </button>
            </div>
          )}

          {selected && (
            <p className="text-xs text-text-tertiary">
              {isVisualAgent ? (
                <span className={cn('font-medium', selected.type === 'browser' ? 'text-blue-400' : 'text-violet-400')}>
                  {selected.name}
                </span>
              ) : (
                <>Testing: <span className="text-text-secondary">{selected.name}</span></>
              )}
            </p>
          )}
          {!selected && (
            <p className="text-xs text-text-tertiary">Select an agent first</p>
          )}
        </div>

        {/* Run tab */}
        {activeTab === 'run' && (
          <>
            {/* Visual agent workspace */}
            {isVisualAgent ? (
              <div className="flex-1 overflow-y-auto flex flex-col">
                {/* Human-needed banner */}
                {humanNeeded && (
                  <div className="px-3 py-2.5 bg-yellow-500/15 border-b border-yellow-500/30 flex items-center gap-2 flex-shrink-0">
                    <AlertTriangle className="w-3.5 h-3.5 text-yellow-400 flex-shrink-0" />
                    <p className="text-xs text-yellow-300 flex-1">{humanNeeded.reason}</p>
                    <button
                      onClick={async () => { await window.api.resumeBrowserTask(); setHumanNeeded(null) }}
                      className="px-2 py-1 text-xxs font-semibold bg-yellow-500/20 border border-yellow-500/30 text-yellow-300 rounded hover:bg-yellow-500/30 transition-colors no-drag-region flex-shrink-0"
                    >Resume</button>
                  </div>
                )}

                {/* URL display strip (browser type only) */}
                {selected?.type === 'browser' && urlInput && (
                  <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border-default bg-bg-secondary flex-shrink-0">
                    <Globe className="w-3 h-3 text-blue-400 flex-shrink-0" />
                    <span className="text-xxs text-text-tertiary font-mono truncate flex-1">{urlInput}</span>
                    <span className="text-xxs text-blue-400 font-medium uppercase tracking-wide flex-shrink-0">live</span>
                  </div>
                )}

                {/* Memory strip */}
                {taskMemory && (taskMemory.notes.length > 0 || taskMemory.lastStablePageDescription) && (
                  <div className="flex items-center gap-2 px-3 py-1 border-b border-border-default bg-bg-secondary/60 flex-shrink-0">
                    <span className="text-xxs text-text-tertiary font-mono flex-shrink-0">mem</span>
                    <p className="text-xxs text-text-tertiary truncate flex-1">
                      {taskMemory.notes.slice(-1)[0] ?? taskMemory.lastStablePageDescription}
                    </p>
                    {taskMemory.loginState === 'logged_in' && (
                      <span className="text-xxs text-emerald-400 flex-shrink-0">auth ✓</span>
                    )}
                  </div>
                )}

                {/* Screenshot view */}
                <div className="flex-shrink-0 border-b border-border-default">
                  {currentScreenshot ? (
                    <img
                      src={`data:image/jpeg;base64,${currentScreenshot}`}
                      alt={selected?.type === 'browser' ? 'Browser screenshot' : 'Desktop screenshot'}
                      className="w-full"
                      style={{ maxHeight: '280px', objectFit: 'contain' }}
                    />
                  ) : (
                    <div
                      style={{ height: '160px' }}
                      className="bg-bg-tertiary flex flex-col items-center justify-center gap-2 text-center"
                    >
                      {selected?.type === 'browser' ? (
                        <Globe className="w-8 h-8 text-text-tertiary" />
                      ) : (
                        <Monitor className="w-8 h-8 text-text-tertiary" />
                      )}
                      <p className="text-xs text-text-tertiary">
                        {selected?.type === 'browser'
                          ? 'A browser window will open when you run a task'
                          : 'Run a task to see the current desktop state'}
                      </p>
                    </div>
                  )}
                  {/* #10 Screenshot filmstrip */}
                  {screenshots.length > 1 && (
                    <div className="flex gap-1 overflow-x-auto p-1.5 bg-bg-tertiary/50">
                      {screenshots.map((s, i) => (
                        <img
                          key={i}
                          src={`data:image/jpeg;base64,${s}`}
                          className={cn(
                            'h-10 w-14 object-cover cursor-pointer rounded border-2 flex-shrink-0 transition-colors',
                            s === currentScreenshot ? 'border-amber-400' : 'border-transparent hover:border-zinc-500'
                          )}
                          onClick={() => setCurrentScreenshot(s)}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* Desktop warning banner */}
                {selected?.type === 'desktop' && (
                  <div className="flex items-center gap-2 px-3 py-2 bg-yellow-500/10 border-b border-yellow-500/20 flex-shrink-0">
                    <AlertTriangle className="w-3.5 h-3.5 text-yellow-400 flex-shrink-0" />
                    <p className="text-xxs text-yellow-300">Desktop agent has full Mac access — use carefully</p>
                  </div>
                )}

                {/* Plan progress widget with breakpoints (#19) */}
                {currentPlan && (
                  <div className="border-b border-border-default px-3 py-2 flex-shrink-0">
                    <div className="flex items-center gap-2 mb-1.5">
                      <ListChecks className="w-3 h-3 text-accent-cyan flex-shrink-0" />
                      <span className="text-xxs font-semibold text-text-secondary uppercase tracking-wide flex-1">Plan</span>
                      <span className="text-xxs font-mono text-accent-cyan">
                        {currentPlan.steps.filter(s => s.status === 'done').length}/{currentPlan.totalSteps}
                      </span>
                    </div>
                    <div className="h-0.5 bg-bg-tertiary rounded-full mb-2 overflow-hidden">
                      <div
                        className="h-full bg-accent-cyan rounded-full transition-all duration-500"
                        style={{ width: `${(currentPlan.steps.filter(s => s.status === 'done').length / Math.max(currentPlan.totalSteps, 1)) * 100}%` }}
                      />
                    </div>
                    <div className="space-y-1">
                      {currentPlan.steps.map(step => (
                        <div
                          key={step.index}
                          className={cn(
                            'flex items-start gap-1.5',
                            step.status === 'active' ? 'opacity-100' : step.status === 'done' ? 'opacity-50' : 'opacity-30'
                          )}
                        >
                          {step.status === 'done' ? (
                            <Check className="w-2.5 h-2.5 text-emerald-400 flex-shrink-0 mt-0.5" />
                          ) : step.status === 'active' ? (
                            <ChevronRight className="w-2.5 h-2.5 text-accent-cyan flex-shrink-0 mt-0.5" />
                          ) : (
                            <span className="w-2.5 h-2.5 flex items-center justify-center flex-shrink-0 mt-0.5">
                              <span className="w-1 h-1 rounded-full bg-text-tertiary block" />
                            </span>
                          )}
                          <p className={cn(
                            'text-xxs leading-relaxed flex-1',
                            step.status === 'active' ? 'text-accent-cyan' : 'text-text-tertiary'
                          )}>
                            {step.description}
                          </p>
                          {/* #19 Breakpoint toggle */}
                          <button
                            onClick={() => toggleBreakpoint(step.index - 1)}
                            className={cn(
                              'flex-shrink-0 p-0.5 rounded transition-colors no-drag-region',
                              breakpoints.includes(step.index - 1) ? 'text-yellow-400' : 'text-zinc-600 hover:text-zinc-400'
                            )}
                            title={breakpoints.includes(step.index - 1) ? 'Remove breakpoint' : 'Add breakpoint before this step'}
                          >
                            <Pause className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* #14 Step log filters + step log */}
                <div className="border-b border-border-default px-3 py-1 flex-shrink-0 flex gap-1 flex-wrap">
                  {['navigation', 'interaction', 'code', 'memory'].map(group => (
                    <button
                      key={group}
                      onClick={() => {
                        setActiveStepFilters(prev => {
                          const next = new Set(prev)
                          if (next.has(group)) next.delete(group)
                          else next.add(group)
                          return next
                        })
                      }}
                      className={cn(
                        'px-1.5 py-0.5 rounded text-xxs font-medium transition-colors no-drag-region',
                        activeStepFilters.has(group) ? 'bg-amber-500/20 text-amber-400' : 'bg-zinc-800 text-zinc-500'
                      )}
                    >
                      {group}
                    </button>
                  ))}
                </div>

                {/* Step log */}
                <div
                  ref={stepLogRef}
                  className="flex-1 overflow-y-auto px-3 py-2 min-h-0"
                  style={{ maxHeight: '120px' }}
                >
                  {visibleSteps.length === 0 && !isRunning && (
                    <p className="text-xxs text-text-tertiary py-2 text-center">Steps will appear here during a run</p>
                  )}
                  {visibleSteps.map((step, i) => (
                    <StepLogItem key={i} step={step} />
                  ))}
                  {isRunning && visibleSteps.length === 0 && (
                    <div className="flex items-center gap-1.5 py-2">
                      <Loader className="w-3 h-3 text-accent-cyan animate-spin" />
                      <span className="text-xxs text-text-tertiary">Starting…</span>
                    </div>
                  )}
                </div>

                {/* Mid-task user message input */}
                {isRunning && (
                  <div className="flex gap-2 px-3 py-2 border-t border-zinc-800 flex-shrink-0">
                    <input
                      type="text"
                      value={userMsg}
                      onChange={e => setUserMsg(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && handleSendUserMessage()}
                      placeholder="Send a message to the agent…"
                      className="flex-1 bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-1.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 no-drag-region"
                    />
                    <button
                      onClick={handleSendUserMessage}
                      disabled={!userMsg.trim()}
                      className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg text-black text-sm font-medium transition-colors no-drag-region"
                    >
                      Send
                    </button>
                  </div>
                )}

                {/* Stats + token budget bar (#9) */}
                {!isRunning && runStats && (runStats.tokensIn > 0 || runStats.tokensOut > 0) && (
                  <p className="text-xxs text-text-tertiary px-3 pb-1 text-right">
                    {runStats.tokensIn + runStats.tokensOut} tokens · {(runStats.latency / 1000).toFixed(1)}s
                  </p>
                )}
                {isRunning && tokenBudget && totalLiveTokens > 0 && (
                  <div className="px-3 py-1 flex-shrink-0">
                    <div className="flex items-center justify-between mb-0.5">
                      <span className="text-xxs text-text-tertiary">Token budget</span>
                      <span className={cn('text-xxs font-mono', tokenBudgetPercent >= 100 ? 'text-red-400' : tokenBudgetPercent >= 80 ? 'text-yellow-400' : 'text-emerald-400')}>
                        {totalLiveTokens.toLocaleString()} / {tokenBudget.toLocaleString()}
                      </span>
                    </div>
                    <div className="h-1 bg-zinc-800 rounded-full overflow-hidden">
                      <div className={cn('h-full rounded-full transition-all', tokenBudgetColor)} style={{ width: `${tokenBudgetPercent}%` }} />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* Text agent output */
              <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
                {/* Screenshot panel for general agents using desktop collaboration tools */}
                {currentScreenshot && (
                  <div className="flex-shrink-0 border border-border-default rounded overflow-hidden">
                    <img
                      src={`data:image/png;base64,${currentScreenshot}`}
                      alt="Desktop screenshot"
                      className="w-full"
                      style={{ maxHeight: '200px', objectFit: 'contain' }}
                    />
                  </div>
                )}
                {/* Step log for collaboration tool actions */}
                {steps.filter(s => s.type !== 'screenshot').length > 0 && (
                  <div className="border border-border-default rounded overflow-hidden flex-shrink-0">
                    <div className="px-2 py-1 border-b border-border-default/50 flex items-center gap-1.5 bg-bg-secondary">
                      <Bot className="w-3 h-3 text-text-tertiary" />
                      <span className="text-xxs font-semibold text-text-tertiary uppercase tracking-wide">Automation Actions</span>
                    </div>
                    <div className="px-2 py-1 max-h-28 overflow-y-auto">
                      {steps.filter(s => s.type !== 'screenshot').map((step, i) => (
                        <StepLogItem key={i} step={step} />
                      ))}
                    </div>
                  </div>
                )}
                {/* Shared memory panel */}
                {Object.keys(sharedMem).length > 0 && (
                  <div className="border border-emerald-700/30 rounded overflow-hidden flex-shrink-0">
                    <button
                      onClick={() => setShowSharedMem(v => !v)}
                      className="w-full flex items-center gap-1.5 px-2 py-1 bg-emerald-900/20 hover:bg-emerald-900/30 transition-colors no-drag-region"
                    >
                      <Database className="w-3 h-3 text-emerald-400" />
                      <span className="text-xxs font-semibold text-emerald-400 uppercase tracking-wide flex-1 text-left">
                        Shared Memory ({Object.keys(sharedMem).length})
                      </span>
                      <ChevronDown className={cn('w-3 h-3 text-emerald-400 transition-transform', showSharedMem && 'rotate-180')} />
                    </button>
                    {showSharedMem && (
                      <div className="px-2 py-1.5 space-y-1 max-h-28 overflow-y-auto">
                        {Object.entries(sharedMem).map(([k, v]) => (
                          <div key={k} className="flex gap-2 text-xxs">
                            <span className="font-semibold text-emerald-400 flex-shrink-0">{k}:</span>
                            <span className="text-text-tertiary truncate">{v}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {streamingOutput || isRunning ? (
                  <div className="flex-1 flex flex-col">
                    <pre
                      ref={outputRef}
                      className="text-xs font-mono text-text-secondary bg-bg-tertiary rounded-md p-3 selectable whitespace-pre-wrap leading-relaxed flex-1 overflow-y-auto"
                    >
                      {streamingOutput}
                      {isRunning && (
                        <span className="inline-block w-1.5 h-3.5 bg-accent-cyan ml-0.5 animate-pulse align-text-bottom" />
                      )}
                    </pre>
                    {!isRunning && runStats && (runStats.tokensIn > 0 || runStats.tokensOut > 0) && (
                      <p className="text-xxs text-text-tertiary mt-1.5 text-right">
                        {runStats.tokensIn + runStats.tokensOut} tokens · {(runStats.latency / 1000).toFixed(1)}s
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center gap-2 text-center">
                    <Play className="w-8 h-8 text-text-tertiary" />
                    <p className="text-xs text-text-tertiary">Enter a prompt below<br/>to test your agent</p>
                  </div>
                )}
              </div>
            )}

            {/* Task input + run/cancel */}
            <div className="p-3 border-t border-border-default space-y-2">
              {/* #1 Task variable fields */}
              {detectedVars.length > 0 && (
                <div className="space-y-1.5">
                  {detectedVars.map(v => (
                    <div key={v} className="flex items-center gap-2">
                      <span className="text-xxs text-amber-400 font-mono w-20 flex-shrink-0">{`{{${v}}}`}</span>
                      <input
                        value={taskVars[v] ?? ''}
                        onChange={e => setTaskVars(prev => ({ ...prev, [v]: e.target.value }))}
                        placeholder={`Enter ${v}…`}
                        className="flex-1 bg-bg-tertiary border border-amber-500/20 rounded px-2 py-1 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan transition-colors"
                      />
                    </div>
                  ))}
                </div>
              )}
              <textarea
                ref={runInputRef}
                value={runInput}
                onChange={(e) => setRunInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  selected?.type === 'browser'
                    ? 'e.g. Go to google.com and search for AI news (⌘↵). Use {{var}} for variables.'
                    : selected?.type === 'desktop'
                      ? 'e.g. Open TextEdit and write "Hello World" (⌘↵)'
                      : 'Enter a task or prompt... (⌘↵ to run)'
                }
                rows={3}
                disabled={!selected || isRunning}
                className="w-full bg-bg-tertiary border border-border-default rounded-md px-3 py-2 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan transition-colors resize-none disabled:opacity-40"
              />

              {/* #9 Token budget + #8 timeout */}
              <div className="flex gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <span className="text-xxs text-text-tertiary">Budget:</span>
                  <input
                    type="number"
                    value={tokenBudget ?? ''}
                    onChange={e => setTokenBudget(e.target.value ? Number(e.target.value) : null)}
                    placeholder="tokens"
                    className="w-20 bg-bg-tertiary border border-border-default rounded px-2 py-0.5 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-xxs text-text-tertiary">Timeout:</span>
                  <input
                    type="number"
                    value={timeoutMinutes ?? ''}
                    onChange={e => setTimeoutMinutes(e.target.value ? Number(e.target.value) : null)}
                    placeholder="min"
                    className="w-14 bg-bg-tertiary border border-border-default rounded px-2 py-0.5 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan"
                  />
                </div>
                {isRunning && (
                  <span className="text-xxs font-mono text-text-tertiary self-center">
                    ⏱ {formatElapsed(elapsedSeconds)}
                  </span>
                )}
              </div>

              {!hasApiKey && (
                <p className="text-xxs text-text-tertiary text-center">Set API key to run agents</p>
              )}

              {/* #6 Queue indicator */}
              {taskQueue.length > 0 && (
                <div className="flex items-center justify-between px-2 py-1 bg-zinc-800 rounded text-xxs text-zinc-400">
                  <span>+{taskQueue.length} in queue</span>
                  <button onClick={clearQueue} className="text-zinc-500 hover:text-zinc-300 no-drag-region">✕</button>
                </div>
              )}

              {isRunning ? (
                <button
                  onClick={handleCancel}
                  className="w-full py-2 rounded-md bg-red-500/20 border border-red-500/30 text-red-400 text-sm font-semibold flex items-center justify-center gap-2 hover:bg-red-500/30 transition-colors no-drag-region"
                >
                  <StopCircle className="w-3.5 h-3.5" />
                  Cancel
                </button>
              ) : (
                <button
                  onClick={() => handleRun()}
                  disabled={!selected || !runInput.trim() || !hasApiKey}
                  className="w-full py-2 rounded-md bg-accent-cyan text-bg-primary text-sm font-semibold flex items-center justify-center gap-2 hover:bg-amber-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors no-drag-region"
                >
                  <Play className="w-3.5 h-3.5" />
                  Run
                </button>
              )}
            </div>
          </>
        )}

        {/* Chat tab */}
        {activeTab === 'chat' && (
          <div className="flex flex-col h-full">
            <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-0">
              {chatMessages.length === 0 && (
                <div className="text-center text-zinc-500 text-sm mt-8">
                  Start a conversation with {selected?.name || 'the agent'}
                </div>
              )}
              {chatMessages.map(msg => (
                <div key={msg.id} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[80%] rounded-lg px-3 py-2 text-sm ${
                    msg.role === 'user'
                      ? 'bg-amber-500/20 text-amber-100 border border-amber-500/30'
                      : 'bg-zinc-800 text-zinc-100 border border-zinc-700'
                  }`}>
                    {msg.role === 'assistant' ? renderMarkdown(msg.content) : msg.content}
                    {msg.streaming && <span className="inline-block w-1.5 h-3.5 bg-amber-400 ml-1 animate-pulse" />}
                  </div>
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>
            {chatTokens && (
              <div className="text-right text-xs text-zinc-600 px-4 pb-1">
                {chatTokens.in} in / {chatTokens.out} out tokens
              </div>
            )}
            <div className="border-t border-zinc-800 p-3 space-y-2">
              <div className="flex gap-2">
                <textarea
                  value={chatInput}
                  onChange={e => setChatInput(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSendChat() } }}
                  placeholder="Message..."
                  rows={2}
                  disabled={isChatting}
                  className="flex-1 bg-zinc-900 border border-zinc-700 rounded px-3 py-2 text-sm text-zinc-100 placeholder-zinc-500 resize-none focus:outline-none focus:border-amber-500/50 disabled:opacity-50 no-drag-region"
                />
                <button
                  onClick={isChatting ? () => window.api.cancelChat() : handleSendChat}
                  className={`px-3 py-2 rounded text-sm font-medium transition-colors no-drag-region ${
                    isChatting
                      ? 'bg-red-500/20 text-red-400 border border-red-500/30 hover:bg-red-500/30'
                      : 'bg-amber-500/20 text-amber-400 border border-amber-500/30 hover:bg-amber-500/30'
                  }`}
                >
                  {isChatting ? '■ Stop' : 'Send ▶'}
                </button>
              </div>
              {chatMessages.length > 0 && (
                <button
                  onClick={() => { setChatMessages([]); setChatTokens(null) }}
                  className="text-xs text-zinc-600 hover:text-zinc-400 transition-colors no-drag-region"
                >
                  ↩ New conversation
                </button>
              )}
            </div>
          </div>
        )}

        {/* History tab */}
        {activeTab === 'history' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-2 min-h-0">
            {/* #16 Analytics */}
            {stats && (
              <div className="flex items-center gap-2 px-2 py-1.5 bg-bg-tertiary rounded-md flex-wrap">
                <BarChart2 className="w-3 h-3 text-text-tertiary flex-shrink-0" />
                <span className="text-xxs text-emerald-400">✓ {stats.successRate}%</span>
                <span className="text-xxs text-text-tertiary">·</span>
                <span className="text-xxs text-text-tertiary">⏱ {(stats.avgLatency / 1000).toFixed(1)}s avg</span>
                <span className="text-xxs text-text-tertiary">·</span>
                <span className="text-xxs text-text-tertiary">{stats.avgTokens.toLocaleString()} avg tok</span>
                {stats.errorCount > 0 && (
                  <>
                    <span className="text-xxs text-text-tertiary">·</span>
                    <span className="text-xxs text-red-400">✗ {stats.errorCount} errors</span>
                  </>
                )}
              </div>
            )}

            {/* #5 Search */}
            <div className="relative">
              <Search className="w-3 h-3 text-text-tertiary absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={historySearch}
                onChange={e => setHistorySearch(e.target.value)}
                placeholder="Search runs…"
                className="w-full bg-bg-tertiary border border-border-default rounded-md pl-7 pr-3 py-1.5 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan transition-colors"
              />
            </div>

            {/* #20 Compare button */}
            {compareSelection.length === 2 && (
              <button
                onClick={() => setShowCompareModal(true)}
                className="w-full py-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-400 text-xs font-medium hover:bg-amber-500/20 transition-colors no-drag-region"
              >
                Compare {compareSelection.length} runs
              </button>
            )}
            {compareSelection.length === 1 && (
              <p className="text-xxs text-text-tertiary text-center">Select one more run to compare</p>
            )}

            {filteredRuns.length === 0 ? (
              <div className="py-12 flex flex-col items-center gap-2 text-center">
                <Clock className="w-8 h-8 text-text-tertiary" />
                <p className="text-xs text-text-tertiary">
                  {historySearch ? 'No runs match your search.' : 'No runs yet.\nRun your agent to see history.'}
                </p>
              </div>
            ) : (
              filteredRuns.map((run) => (
                <RunHistoryItem
                  key={run.id}
                  run={run}
                  onDelete={handleDeleteRun}
                  onRetry={handleRetry}
                  onTogglePin={handleTogglePin}
                  onExport={handleExportRun}
                  compareSelection={compareSelection}
                  onToggleCompare={handleToggleCompare}
                />
              ))
            )}
          </div>
        )}

        {/* #17 Lessons tab */}
        {activeTab === 'lessons' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-2 min-h-0">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-text-secondary">Learned Lessons</span>
              <span className="text-xxs text-text-tertiary">{lessons.length} lessons</span>
            </div>
            {lessons.length === 0 ? (
              <div className="py-12 flex flex-col items-center gap-2 text-center">
                <BookOpen className="w-8 h-8 text-text-tertiary" />
                <p className="text-xs text-text-tertiary">No lessons yet.<br/>Lessons are distilled from completed runs.</p>
              </div>
            ) : (
              lessons.map((lesson, i) => (
                <div key={i} className="flex items-start gap-2 p-2 bg-zinc-800 rounded text-xs">
                  <span className="flex-1 text-zinc-300 leading-relaxed">{lesson}</span>
                  <button
                    onClick={() => handleDeleteLesson(i)}
                    className="text-zinc-500 hover:text-red-400 transition-colors flex-shrink-0 no-drag-region"
                  >✕</button>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* #20 Compare modal */}
      {showCompareModal && compareSelection.length === 2 && (() => {
        const runA = runs.find(r => r.id === compareSelection[0])
        const runB = runs.find(r => r.id === compareSelection[1])
        if (!runA || !runB) return null
        return (
          <CompareModal
            runs={[runA, runB]}
            onClose={() => setShowCompareModal(false)}
          />
        )
      })()}
    </div>
  )
}
