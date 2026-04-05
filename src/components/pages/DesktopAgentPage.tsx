import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Monitor, Play, StopCircle, History, AlertTriangle,
  Check, CheckCircle, XCircle, Clock,
  ListChecks, Brain, Loader, Database,
  ChevronDown, Settings, Trash2, Bot
} from 'lucide-react'
import { useDesktopAgentStore } from '../../store/desktopagent.store'
import type { AgentRun, ExecutionPlan } from '../../types/global'
import { cn, formatDate } from '../../lib/utils'
import { StepIcon } from '../common/StepIcon'
import { StepLogItem } from '../common/StepLogItem'

const DEFAULT_SYSTEM_PROMPT =
  `You are a macOS computer use agent. Execute tasks step by step on the user's desktop.
To work with already-open browsers: use list_open_browsers to see what's open, get_browser_url to read the current URL, browser_navigate to go to a URL, and browser_get_page_text to read page content — before resorting to pixel clicks.
Always activate the target app before clicking or typing. Verify each action by taking a screenshot.`


function PlanTracker({ plan }: { plan: ExecutionPlan }): React.JSX.Element {
  return (
    <div className="absolute bottom-2 left-2 right-2 bg-bg-primary/90 backdrop-blur-sm rounded-md border border-border-default p-2 max-h-36 overflow-y-auto">
      <div className="flex items-center gap-1.5 mb-1.5">
        <ListChecks className="w-3 h-3 text-accent-cyan" />
        <span className="text-xxs font-semibold text-accent-cyan uppercase tracking-wide">Plan</span>
        <span className="text-xxs text-text-tertiary ml-auto">
          {plan.steps.filter(s => s.status === 'done').length}/{plan.totalSteps}
        </span>
      </div>
      <div className="space-y-1">
        {plan.steps.map((step) => (
          <div key={step.index} className="flex items-start gap-1.5">
            <div className="mt-0.5 flex-shrink-0">
              {step.status === 'done' && <Check className="w-3 h-3 text-emerald-400" />}
              {step.status === 'active' && <Loader className="w-3 h-3 text-accent-cyan animate-spin" />}
              {step.status === 'failed' && <XCircle className="w-3 h-3 text-red-400" />}
              {step.status === 'pending' && <Clock className="w-3 h-3 text-text-tertiary" />}
            </div>
            <p className={cn(
              'text-xxs leading-tight',
              step.status === 'done' ? 'text-text-tertiary line-through' :
              step.status === 'active' ? 'text-text-primary' :
              step.status === 'failed' ? 'text-red-400' : 'text-text-tertiary'
            )}>
              {step.description}
            </p>
          </div>
        ))}
      </div>
    </div>
  )
}

function HistoryItem({ run, onDelete }: { run: AgentRun; onDelete: (id: string) => void }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const statusIcon = run.status === 'completed'
    ? <CheckCircle className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
    : run.status === 'error'
      ? <XCircle className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />
      : run.status === 'cancelled'
        ? <XCircle className="w-3.5 h-3.5 text-text-tertiary flex-shrink-0" />
        : <Loader className="w-3.5 h-3.5 text-accent-cyan animate-spin flex-shrink-0" />
  return (
    <div className="rounded-md border border-border-default bg-bg-tertiary overflow-hidden">
      <button
        onClick={() => setExpanded(v => !v)}
        className="w-full flex items-start gap-2 px-3 py-2.5 text-left hover:bg-bg-secondary/50 transition-colors no-drag-region"
      >
        <div className="mt-0.5">{statusIcon}</div>
        <div className="flex-1 min-w-0">
          <p className="text-xs text-text-primary truncate selectable">{run.input}</p>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-xxs text-text-tertiary flex items-center gap-1">
              <Clock className="w-2.5 h-2.5" />
              {formatDate(run.created_at)}
            </span>
            {run.tokens_input > 0 && (
              <span className="text-xxs text-text-tertiary">
                {(run.tokens_input + run.tokens_output).toLocaleString()} tok
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1">
          <ChevronDown className={cn('w-3.5 h-3.5 text-text-tertiary transition-transform', expanded && 'rotate-180')} />
        </div>
      </button>
      {expanded && (
        <div className="px-3 pb-3 border-t border-border-default/50">
          {run.output && (
            <p className="text-xxs text-text-secondary mt-2 leading-relaxed selectable whitespace-pre-wrap">{run.output}</p>
          )}
          {run.error && (
            <p className="text-xxs text-red-400 mt-2 selectable">{run.error}</p>
          )}
          <button
            onClick={(e) => { e.stopPropagation(); onDelete(run.id) }}
            className="mt-2 flex items-center gap-1 text-xxs text-text-tertiary hover:text-red-400 transition-colors no-drag-region"
          >
            <Trash2 className="w-3 h-3" /> Delete
          </button>
        </div>
      )}
    </div>
  )
}

export function DesktopAgentPage(): React.JSX.Element {
  const store = useDesktopAgentStore()
  const [task, setTask] = useState('')
  const [showPrompt, setShowPrompt] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT)
  const [error, setError] = useState<string | null>(null)
  const [permState, setPermState] = useState<'checking' | 'granted' | 'denied'>('checking')
  const [permScreenshot, setPermScreenshot] = useState<string | null>(null)
  const [agentQuestion, setAgentQuestion] = useState<string | null>(null)
  const [userReply, setUserReply] = useState('')
  const [subtaskActive, setSubtaskActive] = useState<{ task: string } | null>(null)
  const [sharedMem, setSharedMem] = useState<Record<string, string>>({})
  const [showMemory, setShowMemory] = useState(false)
  const stepLogRef = useRef<HTMLDivElement>(null)
  const currentRunIdRef = useRef<string | null>(null)

  // Memoized so the array is only rebuilt when steps change
  const visibleSteps = useMemo(
    () =>
      store.steps
        .map((step, idx) => ({ step, idx }))
        .filter(({ step }) => step.type !== 'screenshot')
        .slice(-20),
    [store.steps]
  )

  // Keep ref in sync so IPC callbacks always see the latest runId
  useEffect(() => { currentRunIdRef.current = store.currentRunId }, [store.currentRunId])

  // Permission probe on mount
  useEffect(() => { checkPermission() }, [])

  async function checkPermission() {
    setPermState('checking')
    const result = await window.api.probeDesktopPermission()
    if (result.granted) {
      setPermState('granted')
      setPermScreenshot(result.screenshot ?? null)
    } else {
      setPermState('denied')
    }
  }

  // Load agents and runs on mount, auto-create default if none
  useEffect(() => {
    async function init() {
      const allAgents = await window.api.getAgentConfigs()
      const desktopAgents = allAgents.filter((a: import('../../types/global').AgentConfig) => a.type === 'desktop')
      if (desktopAgents.length === 0) {
        const id = await window.api.createAgentConfig({
          name: 'Desktop Agent',
          type: 'desktop',
          capabilities: JSON.stringify(['desktop', 'browser_control', 'file_system']),
          system_prompt: DEFAULT_SYSTEM_PROMPT,
        })
        const created = { id, name: 'Desktop Agent', type: 'desktop' as const, capabilities: JSON.stringify(['desktop', 'browser_control', 'file_system']), system_prompt: DEFAULT_SYSTEM_PROMPT, created_at: new Date().toISOString(), updated_at: new Date().toISOString() }
        store.setAgents([created])
        store.setSelectedAgentId(id)
      } else {
        store.setAgents(desktopAgents)
        store.setSelectedAgentId(desktopAgents[0].id)
        const runs = await window.api.getRuns(desktopAgents[0].id)
        store.setRuns(runs)
      }
    }
    init().catch(err => console.error('[DesktopAgentPage] init error:', err))
  }, [])

  // IPC event wiring
  useEffect(() => {
    window.api.onAgentStep(({ runId, type, data }: { runId: string; type: string; data: unknown }) => {
      // Allow steps through when currentRunIdRef is null (startup race: ref not
      // yet synced because setCurrentRunId fires after runDesktopTask resolves)
      if (currentRunIdRef.current !== null && runId !== currentRunIdRef.current) return
      if (type === 'screenshot') {
        store.setCurrentScreenshot(data as string)
        store.addScreenshot(data as string)
      } else {
        store.addStep({ type, data } as BrowserStep)
      }
    })

    window.api.onAgentPlanUpdate(({ runId, plan }: { runId: string; plan: ExecutionPlan }) => {
      if (currentRunIdRef.current !== null && runId !== currentRunIdRef.current) return
      store.setCurrentPlan(plan)
    })

    window.api.onAgentTaskComplete(({ runId, tokensIn, tokensOut }: { runId: string; tokensIn: number; tokensOut: number; latency: number }) => {
      if (currentRunIdRef.current !== null && runId !== currentRunIdRef.current) return
      store.setIsRunning(false)
      store.addLiveTokens(tokensIn, tokensOut)
      const agentId = store.selectedAgentId
      if (agentId) window.api.getRuns(agentId).then(store.setRuns).catch(() => {})
    })

    window.api.onAgentTaskError(({ runId, error: err }: { runId: string; error: string }) => {
      if (currentRunIdRef.current !== null && runId !== currentRunIdRef.current) return
      store.setIsRunning(false)
      if (err === 'screen_permission_required') {
        setPermState('denied')
      } else {
        setError(err)
      }
    })

    // Fix 2: auto-transition when main-process polling detects grant
    window.api.onScreenPermissionChanged(({ granted, screenshot }) => {
      if (granted) {
        setPermState('granted')
        setPermScreenshot(screenshot ?? null)
      }
    })

    window.api.onAgentNeedsInput(({ runId, question }) => {
      if (currentRunIdRef.current !== null && runId !== currentRunIdRef.current) return
      setAgentQuestion(question)
    })

    window.api.onCollaborationSubtaskStarted(({ task }) => setSubtaskActive({ task }))
    window.api.onCollaborationSubtaskComplete(() => setSubtaskActive(null))

    return () => {
      window.api.offVisualAgentListeners()
      window.api.offScreenPermissionListener()
      window.api.offAgentNeedsInput()
      window.api.offCollaborationListeners()
    }
  }, [])

  // Auto-scroll step log when a new visible step arrives
  useEffect(() => {
    if (stepLogRef.current) {
      stepLogRef.current.scrollTop = stepLogRef.current.scrollHeight
    }
  }, [visibleSteps.length])

  // Refresh shared memory whenever steps change
  useEffect(() => {
    if (store.steps.length > 0) {
      window.api.getCollaborationMemory().then(setSharedMem).catch(() => {})
    }
  }, [store.steps.length])

  const selectedAgent = store.agents.find(a => a.id === store.selectedAgentId) ?? store.agents[0]

  async function handleRun() {
    if (!task.trim() || !selectedAgent || store.isRunning) return
    setError(null)
    store.clearSteps()
    store.setCurrentPlan(null)
    store.setCurrentScreenshot('')
    store.resetLiveTokens()
    store.setIsRunning(true)

    const effectivePrompt = systemPrompt.trim() || DEFAULT_SYSTEM_PROMPT
    try {
      const runId = await window.api.runDesktopTask(
        selectedAgent.id,
        selectedAgent.name,
        effectivePrompt,
        task
      )
      store.setCurrentRunId(runId)
    } catch (err) {
      store.setIsRunning(false)
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function handleCancel() {
    await window.api.cancelDesktopTask()
    store.setIsRunning(false)
  }

  async function handleReply() {
    if (!userReply.trim()) return
    await window.api.provideDesktopInput(userReply.trim())
    setAgentQuestion(null)
    setUserReply('')
  }

  async function handleDeleteRun(id: string) {
    await window.api.deleteRun(id)
    store.removeRun(id)
  }

  async function handleSelectAgent(id: string) {
    store.setSelectedAgentId(id)
    const runs = await window.api.getRuns(id)
    store.setRuns(runs)
  }

  return (
    <div className="flex h-full bg-bg-primary overflow-hidden">
      {/* ── Left Panel ── */}
      <div className="w-72 flex-shrink-0 border-r border-border-default flex flex-col bg-bg-secondary overflow-hidden">

        {/* Header */}
        <div className="px-4 py-3 border-b border-border-default flex items-center gap-2">
          <Monitor className="w-4 h-4 text-accent-cyan flex-shrink-0" />
          <span className="text-sm font-semibold text-text-primary">Desktop Agent</span>
          <span className="ml-auto text-xxs bg-bg-tertiary border border-border-default text-text-tertiary rounded px-1.5 py-0.5">macOS</span>
        </div>

        {subtaskActive && (
          <div className="mx-3 mt-2 flex items-center gap-2 bg-purple-900/30 border border-purple-700/40 rounded px-3 py-2">
            <Bot className="w-3.5 h-3.5 text-purple-400 flex-shrink-0 animate-pulse" />
            <div className="min-w-0">
              <p className="text-xxs font-semibold text-purple-300">Running as General Agent subtask</p>
              <p className="text-xxs text-purple-400/70 truncate">{subtaskActive.task}</p>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">

          {/* Agent picker */}
          {store.agents.length > 1 && (
            <div>
              <label className="text-xxs font-semibold text-text-tertiary uppercase tracking-wide block mb-1">Agent Config</label>
              <select
                value={store.selectedAgentId ?? ''}
                onChange={e => handleSelectAgent(e.target.value)}
                className="w-full bg-bg-tertiary border border-border-default rounded text-xs text-text-primary px-2 py-1.5 focus:outline-none focus:border-accent-cyan no-drag-region"
              >
                {store.agents.map(a => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
          )}

          {/* System prompt (collapsible) */}
          <div>
            <button
              onClick={() => setShowPrompt(v => !v)}
              className="flex items-center gap-1.5 text-xxs font-semibold text-text-tertiary uppercase tracking-wide hover:text-text-secondary transition-colors no-drag-region w-full"
            >
              <Settings className="w-3 h-3" />
              System Prompt
              <ChevronDown className={cn('w-3 h-3 ml-auto transition-transform', showPrompt && 'rotate-180')} />
            </button>
            {showPrompt && (
              <textarea
                value={systemPrompt}
                onChange={e => setSystemPrompt(e.target.value)}
                rows={5}
                className="mt-1.5 w-full bg-bg-tertiary border border-border-default rounded text-xxs text-text-secondary px-2 py-1.5 resize-none focus:outline-none focus:border-accent-cyan no-drag-region"
              />
            )}
          </div>

          {/* Task input */}
          <div>
            <label className="text-xxs font-semibold text-text-tertiary uppercase tracking-wide block mb-1">Task</label>
            <textarea
              value={task}
              onChange={e => setTask(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && e.metaKey) handleRun() }}
              placeholder="Describe what to do on the desktop…"
              rows={4}
              disabled={store.isRunning}
              className="w-full bg-bg-tertiary border border-border-default rounded text-xs text-text-primary px-2 py-1.5 resize-none focus:outline-none focus:border-accent-cyan placeholder:text-text-tertiary disabled:opacity-60 no-drag-region"
            />
            <p className="text-xxs text-text-tertiary mt-0.5">⌘↵ to run</p>
          </div>

          {/* Run / Cancel */}
          {store.isRunning ? (
            <button
              onClick={handleCancel}
              className="w-full flex items-center justify-center gap-2 bg-red-900/40 hover:bg-red-900/60 border border-red-700/50 text-red-300 rounded text-xs font-medium py-2 transition-colors no-drag-region"
            >
              <StopCircle className="w-3.5 h-3.5" />
              Cancel
            </button>
          ) : (
            <button
              onClick={handleRun}
              disabled={!task.trim() || !selectedAgent}
              className="w-full flex items-center justify-center gap-2 bg-accent-cyan/10 hover:bg-accent-cyan/20 border border-accent-cyan/30 text-accent-cyan rounded text-xs font-medium py-2 transition-colors disabled:opacity-40 disabled:cursor-not-allowed no-drag-region"
            >
              <Play className="w-3.5 h-3.5" />
              Run
            </button>
          )}

          {/* Error */}
          {error && (
            <div className="flex items-start gap-2 bg-red-900/20 border border-red-700/40 rounded p-2">
              <AlertTriangle className="w-3.5 h-3.5 text-red-400 flex-shrink-0 mt-0.5" />
              <p className="text-xxs text-red-300">{error}</p>
            </div>
          )}

          {/* Agent needs input */}
          {agentQuestion !== null && (
            <div className="bg-amber-900/20 border border-amber-700/40 rounded-lg p-3 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0 mt-0.5" />
                <p className="text-xs text-amber-200 leading-relaxed">{agentQuestion}</p>
              </div>
              <div className="flex gap-2">
                <input
                  value={userReply}
                  onChange={e => setUserReply(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleReply() }}
                  placeholder="Type your reply…"
                  className="flex-1 bg-bg-tertiary border border-border-default rounded text-xs text-text-primary px-2 py-1.5 focus:outline-none focus:border-accent-cyan no-drag-region"
                  autoFocus
                />
                <button onClick={handleReply}
                  className="px-3 py-1.5 bg-accent-cyan/10 hover:bg-accent-cyan/20 border border-accent-cyan/30 text-accent-cyan rounded text-xs font-medium no-drag-region">
                  Send
                </button>
              </div>
            </div>
          )}

          {/* Live token counter */}
          {(store.isRunning || store.liveTokens.tokensIn > 0) && (
            <div className="flex items-center gap-1.5 text-xxs text-text-tertiary">
              <span className="text-accent-cyan">↑</span>
              <span>{store.liveTokens.tokensIn.toLocaleString()}</span>
              <span className="text-accent-cyan ml-1">↓</span>
              <span>{store.liveTokens.tokensOut.toLocaleString()}</span>
              <span className="text-text-tertiary ml-1">tokens</span>
            </div>
          )}

          {/* Shared memory */}
          <div>
            <button onClick={() => setShowMemory(v => !v)}
              className="flex items-center gap-1.5 text-xxs font-semibold text-text-tertiary uppercase tracking-wide hover:text-text-secondary transition-colors no-drag-region w-full"
            >
              <Database className="w-3 h-3" />
              Shared Memory ({Object.keys(sharedMem).length})
              <ChevronDown className={cn('w-3 h-3 ml-auto transition-transform', showMemory && 'rotate-180')} />
            </button>
            {showMemory && (
              <div className="mt-1.5 space-y-1">
                {Object.keys(sharedMem).length === 0
                  ? <p className="text-xxs text-text-tertiary text-center py-2">No shared data yet</p>
                  : Object.entries(sharedMem).map(([k, v]) => (
                    <div key={k} className="bg-bg-tertiary rounded px-2 py-1">
                      <p className="text-xxs font-semibold text-emerald-400">{k}</p>
                      <p className="text-xxs text-text-tertiary truncate">{v}</p>
                    </div>
                  ))
                }
                {Object.keys(sharedMem).length > 0 && (
                  <button onClick={() => window.api.clearCollaborationMemory().then(() => setSharedMem({}))}
                    className="text-xxs text-text-tertiary hover:text-red-400 transition-colors no-drag-region"
                  >Clear</button>
                )}
              </div>
            )}
          </div>

          {/* Run history */}
          <div>
            <button
              onClick={() => setShowHistory(v => !v)}
              className="flex items-center gap-1.5 text-xxs font-semibold text-text-tertiary uppercase tracking-wide hover:text-text-secondary transition-colors no-drag-region w-full"
            >
              <History className="w-3 h-3" />
              History ({store.runs.length})
              <ChevronDown className={cn('w-3 h-3 ml-auto transition-transform', showHistory && 'rotate-180')} />
            </button>
            {showHistory && (
              <div className="mt-1.5 space-y-1.5 max-h-64 overflow-y-auto">
                {store.runs.length === 0 && (
                  <p className="text-xxs text-text-tertiary text-center py-3">No runs yet</p>
                )}
                {store.runs.map(run => (
                  <HistoryItem key={run.id} run={run} onDelete={handleDeleteRun} />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Right Panel ── */}
      <div className="flex-1 flex flex-col overflow-hidden">

        {/* Screenshot viewer / Permission gate */}
        <div className="relative flex-shrink-0" style={{ height: '55%' }}>
          {permState === 'checking' && (
            <div className="w-full h-full flex flex-col items-center justify-center bg-bg-tertiary/30">
              <Loader className="w-8 h-8 text-accent-cyan animate-spin mb-3" />
              <p className="text-xs text-text-tertiary">Checking screen recording…</p>
            </div>
          )}

          {permState === 'denied' && (
            <div className="w-full h-full flex items-center justify-center bg-bg-tertiary/30 p-6">
              <div className="max-w-sm w-full bg-bg-secondary border border-border-default rounded-lg p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Monitor className="w-5 h-5 text-accent-cyan flex-shrink-0" />
                  <span className="text-sm font-semibold text-text-primary">Screen Recording Required</span>
                </div>
                <div className="flex items-center gap-2">
                  <XCircle className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />
                  <span className="text-xs text-red-400 font-medium">Not Granted</span>
                </div>
                <p className="text-xs text-text-secondary leading-relaxed">
                  WebAgent needs Screen Recording to see your desktop and complete tasks.
                </p>
                <p className="text-xs text-text-tertiary leading-relaxed">
                  If System Settings shows <strong className="text-text-secondary">"Electron"</strong> instead of <strong className="text-text-secondary">"WebAgent"</strong>, run <code className="text-accent-cyan bg-bg-tertiary px-1 rounded">npm run dev:app</code> instead of <code className="text-accent-cyan bg-bg-tertiary px-1 rounded">npm run dev</code>. This builds and opens <strong className="text-text-secondary">WebAgent.app</strong> so macOS grants permission to the correct identity.
                </p>
                <button
                  onClick={checkPermission}
                  className="w-full flex items-center justify-center gap-2 bg-accent-cyan/10 hover:bg-accent-cyan/20 border border-accent-cyan/40 text-accent-cyan rounded text-xs font-medium py-2 transition-colors no-drag-region"
                >
                  <Play className="w-3.5 h-3.5" />
                  Test Permission
                </button>
                <div className="border-t border-border-default/50 pt-3">
                  <p className="text-xxs text-text-tertiary mb-2">
                    Open System Settings → Privacy &amp; Security → Screen Recording and enable <strong className="text-text-secondary">WebAgent</strong>.
                  </p>
                  <button
                    onClick={() => window.api.openScreenSettings()}
                    className="w-full flex items-center justify-center gap-2 bg-bg-tertiary hover:bg-bg-secondary border border-border-default text-text-secondary rounded text-xs font-medium py-2 transition-colors no-drag-region"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    Open System Settings
                  </button>
                </div>
              </div>
            </div>
          )}

          {permState === 'granted' && (
            <>
              {store.currentScreenshot || permScreenshot ? (
                <img
                  src={`data:image/png;base64,${store.currentScreenshot || permScreenshot}`}
                  alt="Desktop screenshot"
                  className="w-full h-full object-contain bg-zinc-950"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center bg-bg-tertiary/30">
                  <Monitor className="w-12 h-12 text-border-default mb-3" />
                  <p className="text-xs text-text-tertiary">Live desktop view will appear here</p>
                  {store.isRunning && (
                    <div className="flex items-center gap-1.5 mt-2">
                      <Loader className="w-3.5 h-3.5 text-accent-cyan animate-spin" />
                      <span className="text-xs text-accent-cyan">Agent is running…</span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* Plan tracker overlay */}
          {permState === 'granted' && store.currentPlan && store.currentPlan.steps.length > 0 && (
            <PlanTracker plan={store.currentPlan} />
          )}
        </div>

        {/* Step log */}
        <div className="flex-1 overflow-hidden flex flex-col border-t border-border-default">
          <div className="px-3 py-1.5 border-b border-border-default/50 flex items-center gap-2">
            <span className="text-xxs font-semibold text-text-secondary uppercase tracking-wide">⚡ Activity Feed</span>
            {store.isRunning && <span className="w-1.5 h-1.5 rounded-full bg-accent-cyan animate-pulse flex-shrink-0" />}
            {visibleSteps.length > 0 && (
              <span className="text-xxs text-text-tertiary ml-auto">
                {visibleSteps.length} actions
              </span>
            )}
          </div>
          <div ref={stepLogRef} className="flex-1 overflow-y-auto px-3 py-2">
            {visibleSteps.length === 0 ? (
              <p className="text-xxs text-text-tertiary text-center py-6">
                {store.isRunning ? 'Waiting for first action…' : 'Run a task to see steps here'}
              </p>
            ) : (
              visibleSteps.map(({ step, idx }) => <StepLogItem key={idx} step={step} />)
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
