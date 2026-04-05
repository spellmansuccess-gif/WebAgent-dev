import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import {
  Globe, Play, StopCircle, History, AlertTriangle,
  CheckCircle, XCircle, Clock, ListChecks, Brain, Loader,
  Settings, ChevronDown, X, PauseCircle, Mail, CornerDownLeft,
  MessageSquare, Check, ChevronRight, ZoomIn, Maximize2
} from 'lucide-react'
import { useAgentStore } from '../../store/agent.store'
import { useUIStore } from '../../store/ui.store'
import type { BrowserStep, TaskMemory, AgentRun, LastTaskContext, ClarificationResult, TwoFAProgress } from '../../types/global.d'
import { cn, formatDate } from '../../lib/utils'
import { StepIcon } from '../common/StepIcon'
import { StepLogItem } from '../common/StepLogItem'
import { RefreshReplanButton } from '../RefreshReplanButton'
import { TaskFailureLearningPanel } from '../TaskFailureLearningPanel'

const DEFAULT_SYSTEM_PROMPT = `You are a precise web automation agent. Your goal is to complete the user's task by controlling a browser.

Always:
- Take a screenshot after navigation to confirm the page loaded
- Use specific selectors or visible text to find elements
- Handle popups and cookie banners before proceeding
- Report progress at each meaningful step

Email tasks (Gmail, Outlook, Yahoo Mail):
- Gmail: navigate to mail.google.com. Outlook personal: outlook.live.com. Outlook work: outlook.office.com. Yahoo: mail.yahoo.com.
- If not yet logged in: call get_saved_credentials with the email domain (e.g. "gmail.com") then fill login fields.
- Compose new email: click Compose (Gmail) or New message (Outlook) → fill To, Subject, Body → click Send.
- Read email: click the email row in the inbox list to open it.
- Reply: open email → click Reply → type message → click Send.
- Reply all: open email → click the reply dropdown → Reply all.
- Forward: open email → click More options (⋮ or …) → Forward → fill To → Send.
- Delete: select email checkbox → click Delete / Trash icon.
- Search: click the search bar at the top → type query → press Enter.
- Archive (Gmail): select email → click Archive (box with down-arrow icon).
- Labels / Folders: use the left sidebar to open folders; in Gmail click More to expand label list.
- Mark as read/unread: right-click email row or use More options menu.
- When Google blocks automation (login loop / "verify it's you"): stop and tell the user to switch to "Chrome (your session)" browser mode, which reuses their existing Chrome login.

Authentication & 2FA rules (CRITICAL — never violate these):
- If you reach a 2FA, MFA, "verify it's you", or phone-approval page: call request_human_verification and WAIT. Do NOT navigate away. Do NOT retry. The user must act outside the browser first.
- Never call request_human_verification more than once without actually waiting for the user to resume. Each call pauses the agent — you will be notified when the user clicks Resume.
- If you are on accounts.google.com, login.microsoftonline.com, or any OAuth/signin URL: NEVER navigate away. Navigating away destroys the session and you will have to start login from scratch.
- Third-party Google Sign-In (e.g. "Sign in with Google" on Coursera, LinkedIn, etc.) always requires the user's existing Chrome session. Tell the user to switch to "Chrome (your session)" before attempting it.`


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
    <div className="rounded-md border border-border-default bg-bg-tertiary overflow-hidden group">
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
            {run.status === 'completed' && run.tokens_output > 0 && (
              <span className="text-xxs text-text-tertiary">
                {run.tokens_input + run.tokens_output} tok · {(run.latency_ms / 1000).toFixed(1)}s
              </span>
            )}
          </div>
        </div>
        <button
          onClick={(e) => { e.stopPropagation(); onDelete(run.id) }}
          className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-text-tertiary hover:text-red-400 transition-all flex-shrink-0 text-xs no-drag-region"
        >
          ✕
        </button>
      </button>
      {expanded && (
        <div className="border-t border-border-default px-3 py-2 space-y-1.5">
          {run.output && (
            <pre className="text-xs font-mono text-text-secondary whitespace-pre-wrap leading-relaxed selectable max-h-48 overflow-y-auto">
              {run.output}
            </pre>
          )}
          {run.error && (
            <p className="text-xs text-red-400 font-mono selectable">{run.error}</p>
          )}
        </div>
      )}
    </div>
  )
}

// ── Zoom modal ──────────────────────────────────────────────────
function ZoomModal({ src, onClose }: { src: string; onClose: () => void }): React.JSX.Element {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative max-w-[92vw] max-h-[92vh] rounded-lg overflow-hidden shadow-2xl border border-border-default"
        onClick={e => e.stopPropagation()}
        style={{ animation: 'fade-in 0.15s ease-out' }}
      >
        <img
          src={`data:image/jpeg;base64,${src}`}
          alt="Browser screenshot zoomed"
          className="block max-w-[92vw] max-h-[92vh] object-contain"
          draggable={false}
        />
        <button
          onClick={onClose}
          className="absolute top-2 right-2 p-1.5 rounded-full bg-bg-primary/80 text-text-tertiary hover:text-text-primary transition-colors no-drag-region"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  )
}

export function WebAutomationAgent(): React.JSX.Element {
  const {
    runs, isRunning, currentRunId,
    setRuns, setIsRunning, setCurrentRunId, removeRun,
    steps, currentScreenshot, screenshots, currentUrl,
    addStep, clearSteps, addScreenshot, setCurrentScreenshot, setCurrentUrl,
    currentPlan, taskMemory, humanNeeded, isPaused,
    setCurrentPlan, setTaskMemory, setHumanNeeded, setIsPaused
  } = useAgentStore()

  const { setCurrentSection } = useUIStore()

  const [agentId, setAgentId] = useState<string | null>(null)
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT)
  const [task, setTask] = useState(() => {
    const saved = localStorage.getItem('webagent:lastTask') ?? ''
    return saved.slice(0, 2000) // guard against oversized persisted values
  })
  const [hasApiKey, setHasApiKey] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [runStats, setRunStats] = useState<{ tokensIn: number; tokensOut: number; cacheWrite: number; cacheRead: number; costUSD: number; latency: number } | null>(null)
  const [liveTokens, setLiveTokens] = useState<{ tokensIn: number; tokensOut: number; cacheRead: number; costUSD: number } | null>(null)
  const [outcomeText, setOutcomeText] = useState<string | null>(null)
  const [outcomeStatus, setOutcomeStatus] = useState<'completed' | 'error' | null>(null)
  const [selectedBrowser, setSelectedBrowser] = useState<'chromium' | 'chrome' | 'firefox' | 'chrome-cdp'>('chromium')
  const [lastContext, setLastContext] = useState<LastTaskContext | null>(null)
  const [userMsg, setUserMsg] = useState('')
  const [clarifying, setClarifying] = useState(false)
  const [clarificationQuestions, setClarificationQuestions] = useState<string[]>([])
  const [clarificationAnswers, setClarificationAnswers] = useState<string[]>([])
  const [taskError, setTaskError] = useState<string | null>(null)
  const [showFailurePanel, setShowFailurePanel] = useState(false)
  const [twoFAProgress, setTwoFAProgress] = useState<TwoFAProgress | null>(null)

  // Browser view state
  const [shotKey, setShotKey] = useState(0)             // increments on each new screenshot → triggers fade-in
  const [screenshotAge, setScreenshotAge] = useState(0) // seconds since last screenshot
  const [filmstripIdx, setFilmstripIdx] = useState<number | null>(null) // null = live
  const [zoomSrc, setZoomSrc] = useState<string | null>(null)
  const shotTimeRef = useRef<number>(0)

  const stepLogRef = useRef<HTMLDivElement>(null)
  const filmstripRef = useRef<HTMLDivElement>(null)
  const currentRunIdRef = useRef<string | null>(null)
  const agentIdRef = useRef<string | null>(null)
  useEffect(() => { currentRunIdRef.current = currentRunId }, [currentRunId])
  useEffect(() => { agentIdRef.current = agentId }, [agentId])

  // Increment age counter every second when we have a screenshot
  useEffect(() => {
    if (!currentScreenshot) return
    const t = setInterval(() => {
      setScreenshotAge(Math.floor((Date.now() - shotTimeRef.current) / 1000))
    }, 1000)
    return () => clearInterval(t)
  }, [currentScreenshot])

  // Persist task text
  useEffect(() => { localStorage.setItem('webagent:lastTask', task) }, [task])

  // Init
  useEffect(() => {
    async function init() {
      const settings = await window.api.getSettings()
      setHasApiKey(!!settings.anthropicApiKey)
      if (settings.defaultSystemPrompt) setSystemPrompt(settings.defaultSystemPrompt)
      if (settings.lastTaskContext) setLastContext(settings.lastTaskContext)

      const configs = await window.api.getAgentConfigs()
      const existing = configs.find(c => c.name === 'Web Automator' && c.type === 'browser')
      if (existing) {
        setAgentId(existing.id)
        window.api.getRuns(existing.id).then(setRuns).catch(err => console.error('[WebAutomationAgent] getRuns failed:', err))
      } else {
        const id = await window.api.createAgentConfig({
          name: 'Web Automator',
          type: 'browser',
          capabilities: '[]',
          system_prompt: settings.defaultSystemPrompt ?? systemPrompt
        })
        setAgentId(id)
        setRuns([])
      }
    }
    init().catch(err => console.error('[WebAutomationAgent] init failed:', err))
  }, [])

  // Event listeners
  useEffect(() => {
    window.api.onAgentStep((step) => {
      if (currentRunIdRef.current !== null && step.runId !== currentRunIdRef.current) return
      addStep(step as BrowserStep)
      if (step.type === 'screenshot') {
        const data = step.data as string
        setCurrentScreenshot(data)
        addScreenshot(data)
        shotTimeRef.current = Date.now()
        setScreenshotAge(0)
        setShotKey(k => k + 1)
        setFilmstripIdx(null) // snap back to live on new screenshot
        // Auto-scroll filmstrip to end
        requestAnimationFrame(() => {
          if (filmstripRef.current) {
            filmstripRef.current.scrollLeft = filmstripRef.current.scrollWidth
          }
        })
      }
      if (step.type === 'memory_update') setTaskMemory(step.data as TaskMemory)
      if (step.type === 'outcome') setOutcomeText(step.data as string)
    })
    window.api.onTokenUpdate(({ runId, tokensIn, tokensOut, cacheRead, costUSD }) => {
      if (currentRunIdRef.current !== null && runId !== currentRunIdRef.current) return
      setLiveTokens({ tokensIn, tokensOut, cacheRead, costUSD })
    })
    window.api.onAgentTaskComplete(({ runId, tokensIn, tokensOut, cacheWrite, cacheRead, costUSD, latency }) => {
      if (currentRunIdRef.current !== null && runId !== currentRunIdRef.current) return
      setIsRunning(false)
      setLiveTokens(null)
      setRunStats({ tokensIn, tokensOut, cacheWrite, cacheRead, costUSD, latency })
      setOutcomeStatus('completed')
      setCurrentRunId(null)
      if (agentIdRef.current) window.api.getRuns(agentIdRef.current).then(setRuns).catch(err => console.error('[WebAutomationAgent] getRuns failed:', err))
      window.api.getSettings().then(s => { if (s.lastTaskContext) setLastContext(s.lastTaskContext) }).catch(() => {})
    })
    window.api.onAgentTaskError(({ runId, error }) => {
      if (currentRunIdRef.current !== null && runId !== currentRunIdRef.current) return
      setIsRunning(false)
      setLiveTokens(null)
      setOutcomeStatus('error')
      setOutcomeText(error)
      setTaskError(error)
      setShowFailurePanel(true)
      addStep({ runId: runId ?? currentRunIdRef.current ?? '', type: 'thinking', data: `Error: ${error}` })
      setCurrentRunId(null)
      if (agentIdRef.current) window.api.getRuns(agentIdRef.current).then(setRuns).catch(err => console.error('[WebAutomationAgent] getRuns failed:', err))
    })
    window.api.onUrlChange(({ url }) => setCurrentUrl(url))
    window.api.onAgentPlanUpdate(({ runId, plan }) => {
      if (currentRunIdRef.current !== null && runId !== currentRunIdRef.current) return
      setCurrentPlan(plan)
    })
    window.api.onAgentHumanNeeded(({ runId, reason }) => {
      if (currentRunIdRef.current !== null && runId !== currentRunIdRef.current) return
      setHumanNeeded({ reason })
    })
    window.api.onTwoFAProgress((info) => {
      if (currentRunIdRef.current !== null && info.runId !== currentRunIdRef.current) return
      setTwoFAProgress(info.phase === 'complete' ? null : info)
    })
    return () => {
      window.api.offVisualAgentListeners()
      window.api.offTwoFAProgress()
    }
  }, [])

  const visibleSteps = useMemo(
    () => steps.map((step, idx) => ({ step, idx })).filter(({ step }) => step.type !== 'screenshot'),
    [steps]
  )

  useEffect(() => {
    if (stepLogRef.current) stepLogRef.current.scrollTop = stepLogRef.current.scrollHeight
  }, [visibleSteps.length])

  async function doRun(finalTask: string) {
    clearSteps()
    setCurrentScreenshot('')
    setRunStats(null)
    setLiveTokens(null)
    setOutcomeText(null)
    setOutcomeStatus(null)
    setTaskError(null)
    setShowFailurePanel(false)
    setIsRunning(true)
    setShowHistory(false)
    setShotKey(0)
    setScreenshotAge(0)
    setFilmstripIdx(null)
    try {
      const runId = await window.api.runBrowserTask(agentId!, 'Web Automator', systemPrompt, finalTask, selectedBrowser)
      setCurrentRunId(runId)
    } catch (err) {
      console.error('[doRun] runBrowserTask failed:', err)
      setIsRunning(false)
      setTaskError(`Failed to start task: ${err instanceof Error ? err.message : String(err)}`)
      setShowFailurePanel(true)
    }
  }

  async function handleRun() {
    if (!task.trim() || !agentId || isRunning || !hasApiKey) return
    setClarifying(true)
    try {
      const result: ClarificationResult = await window.api.clarifyTask(task, systemPrompt)
      setClarifying(false)
      if (result.needsClarification) {
        setClarificationQuestions(result.questions)
        setClarificationAnswers(result.questions.map(() => ''))
        return
      }
      await doRun(task)
    } catch (err) {
      console.error('[handleRun] clarifyTask failed:', err)
      setClarifying(false)
    }
  }

  async function handleRunWithAnswers() {
    const enrichedTask = clarificationAnswers.every(a => !a.trim())
      ? task
      : `${task}\n\nAdditional context:\n${clarificationQuestions.map((q, i) => `Q: ${q}\nA: ${clarificationAnswers[i] || '(no answer)'}`).join('\n')}`
    setClarificationQuestions([])
    setClarificationAnswers([])
    await doRun(enrichedTask)
  }

  async function handleStop() {
    try {
      await window.api.cancelBrowserTask()
      setIsRunning(false)
      setCurrentRunId(null)
    } catch (err) { console.error('[handleStop] failed:', err) }
  }

  async function handlePause() {
    try {
      await window.api.pauseTask()
      setIsPaused(true)
    } catch (err) { console.error('[handlePause] failed:', err) }
  }

  async function handleResume() {
    try {
      await window.api.resumeBrowserTask()
      setHumanNeeded(null)
      setIsPaused(false)
    } catch (err) { console.error('[handleResume] failed:', err) }
  }

  async function handleDeleteRun(id: string) {
    try {
      await window.api.deleteRun(id)
      removeRun(id)
    } catch (err) { console.error('[handleDeleteRun] failed:', err) }
  }

  async function handleDismissContext() {
    try {
      await window.api.saveSettings({ lastTaskContext: null })
      setLastContext(null)
    } catch (err) { console.error('[handleDismissContext] failed:', err) }
  }

  async function handleSendUserMessage() {
    const msg = userMsg.trim()
    if (!msg || (!isRunning && !isPaused)) return
    setUserMsg('')
    try { await window.api.sendUserMessage(msg) } catch (err) { console.error('sendUserMessage failed:', err) }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); handleRun() }
  }

  const handleZoomOpen = useCallback((src: string) => { setZoomSrc(src) }, [])
  const handleZoomClose = useCallback(() => { setZoomSrc(null) }, [])

  const doneSteps = currentPlan ? currentPlan.steps.filter(s => s.status === 'done').length : 0
  const activeStep = currentPlan?.steps.find(s => s.status === 'active')
  const isEmailTask = /email|gmail|outlook|inbox|compose|mail\.google|yahoo.?mail/i.test(task)

  // Derive page title from URL
  const pageTitle = currentUrl
    ? (() => { try { return new URL(currentUrl).hostname.replace(/^www\./, '') } catch { return '' } })()
    : ''

  // Which screenshot to show in main view
  const displayedScreenshot = filmstripIdx !== null ? screenshots[filmstripIdx] : currentScreenshot
  const isLiveView = filmstripIdx === null

  // Age label
  const ageLabel = screenshotAge < 5 ? 'just now'
    : screenshotAge < 60 ? `${screenshotAge}s ago`
    : `${Math.floor(screenshotAge / 60)}m ago`

  return (
    <div className="flex flex-col h-full bg-bg-primary">
      {/* Zoom modal */}
      {zoomSrc && <ZoomModal src={zoomSrc} onClose={handleZoomClose} />}

      {/* Header bar */}
      <div className="flex items-center gap-3 px-4 py-2.5 border-b border-border-default bg-bg-secondary flex-shrink-0">
        <Globe className="w-4 h-4 text-accent-cyan flex-shrink-0" />
        <span className="text-sm font-semibold text-text-primary">Web Automation</span>
        {/* Status badge */}
        <span className={cn(
          'px-2 py-0.5 rounded-full text-xxs font-semibold uppercase tracking-wide',
          isRunning
            ? 'bg-accent-cyan/20 text-accent-cyan'
            : humanNeeded
              ? 'bg-yellow-500/20 text-yellow-300'
              : 'bg-bg-tertiary text-text-tertiary'
        )}>
          {isRunning ? 'Running' : humanNeeded ? 'Waiting' : 'Idle'}
        </span>
        {/* Live cost during run */}
        {isRunning && liveTokens && (
          <span className="text-xxs text-accent-cyan/70 font-mono tabular-nums">
            ${liveTokens.costUSD.toFixed(4)} · {((liveTokens.tokensIn + liveTokens.tokensOut) / 1000).toFixed(1)}k tok
            {liveTokens.cacheRead > 0 && <span className="text-green-400/70"> ↩{(liveTokens.cacheRead / 1000).toFixed(1)}k cached</span>}
          </span>
        )}
        {/* Final stats after run */}
        {runStats && !isRunning && (
          <span className="text-xxs text-text-tertiary font-mono selectable" title={`In: ${runStats.tokensIn} · Out: ${runStats.tokensOut} · Cache write: ${runStats.cacheWrite} · Cache read: ${runStats.cacheRead}`}>
            ${runStats.costUSD.toFixed(4)} · {((runStats.tokensIn + runStats.tokensOut) / 1000).toFixed(1)}k tok · {(runStats.latency / 1000).toFixed(1)}s
            {runStats.cacheRead > 0 && <span className="text-green-400/70"> ↩{(runStats.cacheRead / 1000).toFixed(1)}k cached</span>}
          </span>
        )}
        <div className="flex-1" />
        <button
          onClick={() => setShowHistory(v => !v)}
          className={cn(
            'flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors no-drag-region',
            showHistory ? 'bg-amber-500/15 text-accent-cyan' : 'text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary'
          )}
        >
          <History className="w-3.5 h-3.5" />
          History {runs.length > 0 && <span className="opacity-60">{runs.length}</span>}
        </button>
      </div>

      {/* API key missing banner */}
      {!hasApiKey && (
        <div className="flex items-center gap-2.5 px-4 py-2.5 bg-yellow-500/10 border-b border-yellow-500/20 flex-shrink-0">
          <AlertTriangle className="w-4 h-4 text-yellow-400 flex-shrink-0" />
          <p className="text-xs text-yellow-300 flex-1">Anthropic API key not set — the agent won't run without it.</p>
          <button
            onClick={() => setCurrentSection('settings')}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-yellow-500/20 border border-yellow-500/30 text-yellow-300 text-xs font-semibold hover:bg-yellow-500/30 transition-colors no-drag-region"
          >
            <Settings className="w-3 h-3" /> Go to Settings
          </button>
        </div>
      )}

      {/* Prior context badge */}
      {lastContext && !isRunning && (
        <div className="flex items-start gap-2.5 px-4 py-2.5 bg-amber-500/10 border-b border-amber-500/20 flex-shrink-0">
          <CornerDownLeft className="w-3.5 h-3.5 text-amber-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-xs text-amber-300 truncate">
              Prior context: "{lastContext.task.length > 60 ? lastContext.task.slice(0, 60) + '…' : lastContext.task}"
            </p>
            <p className="text-xxs text-amber-500 mt-0.5">
              {lastContext.url ? (() => { try { return new URL(lastContext.url).hostname } catch { return lastContext.url } })() : 'unknown url'}
              {' · '}
              {(() => {
                const diff = Date.now() - new Date(lastContext.completedAt).getTime()
                const mins = Math.floor(diff / 60000)
                if (mins < 1) return 'just now'
                if (mins < 60) return `${mins} min ago`
                return `${Math.floor(mins / 60)}h ago`
              })()}
            </p>
          </div>
          <button onClick={handleDismissContext} className="p-0.5 rounded text-amber-500 hover:text-amber-300 transition-colors no-drag-region flex-shrink-0" title="Clear prior context">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Email tip */}
      {isEmailTask && selectedBrowser !== 'chrome-cdp' && !isRunning && (
        <div className="flex items-center gap-2.5 px-4 py-2 bg-blue-500/10 border-b border-blue-500/20 flex-shrink-0">
          <Mail className="w-3.5 h-3.5 text-blue-400 flex-shrink-0" />
          <p className="text-xs text-blue-300 flex-1">
            Email tasks work best with <strong className="text-blue-200">Chrome (your session)</strong> — reuses your existing login.
          </p>
          <button onClick={() => setSelectedBrowser('chrome-cdp')} className="flex-shrink-0 px-2.5 py-1 rounded bg-blue-500/20 border border-blue-500/30 text-blue-300 text-xs font-semibold hover:bg-blue-500/30 transition-colors no-drag-region">Switch</button>
        </div>
      )}

      {/* Task bar */}
      <div className="flex items-start gap-2 px-4 py-3 border-b border-border-default bg-bg-secondary flex-shrink-0">
        <div className="flex-1 flex flex-col gap-0">
          <textarea
            value={task}
            onChange={(e) => setTask(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Describe what you want the browser agent to do… (⌘↵ to run)"
            rows={2}
            disabled={isRunning}
            spellCheck={true}
            autoCorrect="on"
            autoCapitalize="sentences"
            className="w-full bg-bg-tertiary border border-border-default rounded-md px-3 py-2 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan focus:ring-1 focus:ring-accent-cyan/30 transition-colors resize-none disabled:opacity-50"
          />
          {clarificationQuestions.length > 0 && (
            <div className="mt-2 rounded-lg border border-amber-700/40 bg-amber-900/20 px-3 py-2.5 space-y-2">
              <p className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5" />
                A few quick questions before I start:
              </p>
              {clarificationQuestions.map((q, i) => (
                <div key={i} className="space-y-1">
                  <p className="text-xs text-amber-200">{q}</p>
                  <input
                    type="text"
                    value={clarificationAnswers[i]}
                    onChange={e => { const next = [...clarificationAnswers]; next[i] = e.target.value; setClarificationAnswers(next) }}
                    onKeyDown={e => e.key === 'Enter' && i === clarificationQuestions.length - 1 && handleRunWithAnswers()}
                    placeholder="Your answer…"
                    spellCheck={true}
                    autoCorrect="on"
                    autoCapitalize="sentences"
                    className="w-full bg-bg-tertiary border border-border-default rounded-md px-2.5 py-1.5 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan transition-colors no-drag-region"
                  />
                </div>
              ))}
              <div className="flex gap-2 pt-1">
                <button onClick={handleRunWithAnswers} className="flex-1 px-3 py-1.5 bg-accent-cyan hover:bg-cyan-300 rounded-lg text-bg-primary text-xs font-semibold transition-colors no-drag-region">Run with context</button>
                <button onClick={() => { setClarificationQuestions([]); setClarificationAnswers([]); doRun(task) }} className="px-3 py-1.5 bg-bg-tertiary border border-border-default hover:border-accent-cyan rounded-lg text-text-tertiary text-xs transition-colors no-drag-region">Skip</button>
              </div>
            </div>
          )}
        </div>
        {/* Browser selector */}
        <div className="relative flex-shrink-0 self-center">
          <select
            value={selectedBrowser}
            onChange={(e) => setSelectedBrowser(e.target.value as typeof selectedBrowser)}
            disabled={isRunning}
            className="appearance-none bg-bg-tertiary border border-border-default rounded-md pl-2.5 pr-7 py-1.5 text-xs text-text-secondary focus:outline-none focus:border-accent-cyan transition-colors disabled:opacity-50 cursor-pointer"
          >
            <option value="chromium">Chromium</option>
            <option value="chrome">Chrome</option>
            <option value="firefox">Firefox</option>
            <option value="chrome-cdp">Chrome (your session)</option>
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 w-3 h-3 text-text-tertiary" />
        </div>
        {isRunning ? (
          <div className="flex items-center gap-1.5 flex-shrink-0">
            {!twoFAProgress && (!isPaused ? (
              <button onClick={handlePause} className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-yellow-500/20 border border-yellow-500/30 text-yellow-300 text-sm font-semibold hover:bg-yellow-500/30 transition-colors no-drag-region h-[60px]">
                <PauseCircle className="w-4 h-4" /> Pause
              </button>
            ) : (
              <button onClick={handleResume} className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-sm font-semibold hover:bg-emerald-500/30 transition-colors no-drag-region h-[60px]">
                <Play className="w-4 h-4" /> Resume
              </button>
            ))}
            <button onClick={handleStop} className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-red-500/20 border border-red-500/30 text-red-400 text-sm font-semibold hover:bg-red-500/30 transition-colors no-drag-region h-[60px]">
              <StopCircle className="w-4 h-4" /> Stop
            </button>
            <RefreshReplanButton task={task} />
          </div>
        ) : (
          <button
            onClick={handleRun}
            disabled={!task.trim() || !hasApiKey || !agentId || clarifying}
            className="flex items-center gap-1.5 px-3 py-2 rounded-md bg-accent-cyan text-bg-primary text-sm font-semibold hover:bg-cyan-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors no-drag-region flex-shrink-0 h-[60px]"
          >
            {clarifying ? <><Loader className="w-4 h-4 animate-spin" /> Thinking…</> : <><Play className="w-4 h-4" /> Run</>}
          </button>
        )}
      </div>

      {/* History panel */}
      {showHistory ? (
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {runs.length === 0 ? (
            <div className="py-16 flex flex-col items-center gap-2 text-center">
              <History className="w-8 h-8 text-text-tertiary" />
              <p className="text-xs text-text-tertiary">No runs yet.<br />Run a task to see history.</p>
            </div>
          ) : runs.map(run => <HistoryItem key={run.id} run={run} onDelete={handleDeleteRun} />)}
        </div>
      ) : (
        /* Main two-panel workspace */
        <div className="flex flex-1 overflow-hidden min-h-0">

          {/* ── LEFT: Browser View ───────────────────────────── */}
          <div className="flex flex-col flex-shrink-0 border-r border-border-default" style={{ width: '55%' }}>

            {/* Step overlay — shown on top of screenshot area */}
            {activeStep && isRunning && (
              <div className="flex items-center gap-2 px-3 py-1.5 bg-accent-cyan/10 border-b border-accent-cyan/20 flex-shrink-0">
                <ChevronRight className="w-3 h-3 text-accent-cyan flex-shrink-0" />
                <span className="text-xxs text-accent-cyan font-medium truncate flex-1">
                  Step {activeStep.index}/{currentPlan!.totalSteps} — {activeStep.description}
                </span>
                {!isLiveView && (
                  <button
                    onClick={() => setFilmstripIdx(null)}
                    className="text-xxs text-accent-cyan/70 hover:text-accent-cyan font-medium no-drag-region flex-shrink-0"
                  >
                    ↩ Live
                  </button>
                )}
              </div>
            )}
            {/* "Viewing history" notice when filmstrip frame selected */}
            {!isLiveView && !activeStep && (
              <div className="flex items-center gap-2 px-3 py-1.5 bg-bg-tertiary border-b border-border-default flex-shrink-0">
                <span className="text-xxs text-text-tertiary flex-1">
                  Viewing frame {filmstripIdx! + 1} of {screenshots.length}
                </span>
                <button onClick={() => setFilmstripIdx(null)} className="text-xxs text-accent-cyan hover:text-accent-cyan/80 font-medium no-drag-region">↩ Live</button>
              </div>
            )}

            {/* Screenshot area */}
            <div className="flex-1 relative min-h-0 overflow-hidden bg-bg-tertiary">
              {displayedScreenshot ? (
                <>
                  {/* Pulsing ring when running and on live view */}
                  {isRunning && isLiveView && (
                    <div className="absolute inset-0 pointer-events-none z-10 rounded-none ring-2 ring-accent-cyan/40 animate-pulse" />
                  )}
                  <img
                    key={isLiveView ? shotKey : `hist-${filmstripIdx}`}
                    src={`data:image/jpeg;base64,${displayedScreenshot}`}
                    alt="Browser screenshot"
                    className="w-full h-full object-contain cursor-zoom-in"
                    style={{ animation: 'fade-in 0.18s ease-out' }}
                    onClick={() => handleZoomOpen(displayedScreenshot)}
                    draggable={false}
                  />
                  {/* Age badge — top right */}
                  {isLiveView && currentScreenshot && (
                    <div className={cn(
                      'absolute top-2 right-2 flex items-center gap-1 px-1.5 py-0.5 rounded text-xxs font-mono transition-colors',
                      screenshotAge < 10
                        ? 'bg-bg-primary/60 text-accent-cyan/80'
                        : 'bg-bg-primary/60 text-text-tertiary'
                    )}>
                      {screenshotAge < 5 ? (
                        <span className="w-1.5 h-1.5 rounded-full bg-accent-cyan animate-pulse inline-block" />
                      ) : null}
                      {ageLabel}
                    </div>
                  )}
                  {/* Zoom hint */}
                  <div className="absolute bottom-2 left-2 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                    <div className="flex items-center gap-1 bg-bg-primary/70 rounded px-1.5 py-0.5">
                      <ZoomIn className="w-2.5 h-2.5 text-text-tertiary" />
                      <span className="text-xxs text-text-tertiary">click to zoom</span>
                    </div>
                  </div>
                  {/* Running indicator */}
                  {isRunning && isLiveView && (
                    <div className="absolute bottom-2 right-2 flex items-center gap-1 bg-bg-primary/70 rounded px-1.5 py-0.5">
                      <Loader className="w-2.5 h-2.5 text-accent-cyan animate-spin" />
                      <span className="text-xxs text-accent-cyan">live</span>
                    </div>
                  )}
                </>
              ) : isRunning ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 h-full">
                  <Loader className="w-8 h-8 text-accent-cyan animate-spin" />
                  <span className="text-xs text-text-tertiary">Launching browser…</span>
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center p-8 h-full">
                  <Globe className="w-12 h-12 text-text-tertiary" />
                  <div>
                    <p className="text-sm text-text-secondary font-medium">Browser View</p>
                    <p className="text-xs text-text-tertiary mt-1">Screenshots appear here during a run</p>
                  </div>
                </div>
              )}
            </div>

            {/* URL bar */}
            <div className="flex items-center gap-2 px-3 py-1.5 border-t border-border-default bg-bg-secondary flex-shrink-0 min-h-[28px]">
              <Globe className="w-3 h-3 text-blue-400 flex-shrink-0 shrink-0" />
              <div className="flex-1 min-w-0">
                {pageTitle && (
                  <span className="text-xxs text-text-secondary font-medium mr-1.5">{pageTitle}</span>
                )}
                <span className="text-xxs text-text-tertiary font-mono truncate selectable">{currentUrl || '—'}</span>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                {selectedBrowser === 'chrome-cdp' && (
                  <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-xxs text-emerald-400 font-medium">
                    Your Chrome
                  </span>
                )}
                {isRunning && isLiveView && (
                  <span className="text-xxs text-blue-400 font-medium uppercase tracking-wide">live</span>
                )}
              </div>
            </div>

            {/* Filmstrip */}
            {screenshots.length > 0 && (
              <div
                ref={filmstripRef}
                className="flex gap-1 px-2 py-1.5 border-t border-border-default bg-bg-primary overflow-x-auto flex-shrink-0 scrollbar-thin"
                style={{ scrollbarWidth: 'thin' }}
              >
                {screenshots.map((shot, i) => {
                  const isSelected = filmstripIdx === i
                  const isLatest = i === screenshots.length - 1
                  return (
                    <button
                      key={i}
                      onClick={() => setFilmstripIdx(isSelected && isLatest ? null : i)}
                      className={cn(
                        'flex-shrink-0 relative rounded overflow-hidden border transition-all no-drag-region',
                        isSelected
                          ? 'border-accent-cyan ring-1 ring-accent-cyan/50'
                          : isLatest && filmstripIdx === null
                            ? 'border-accent-cyan/40'
                            : 'border-border-default opacity-60 hover:opacity-90 hover:border-border-default'
                      )}
                      style={{ width: 56, height: 36 }}
                      title={`Frame ${i + 1}`}
                    >
                      <img
                        src={`data:image/jpeg;base64,${shot}`}
                        alt={`Frame ${i + 1}`}
                        className="w-full h-full object-cover"
                        draggable={false}
                      />
                      {isLatest && filmstripIdx === null && (
                        <span className="absolute bottom-0 right-0 bg-accent-cyan/90 text-bg-primary text-xxs px-0.5 leading-tight font-bold">●</span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* ── RIGHT: Control Panel ─────────────────────────── */}
          <div className="flex flex-col flex-1 overflow-hidden min-h-0">
            {/* Pause banner */}
            {isPaused && !twoFAProgress && (
              <div className="flex items-center gap-2 px-3 py-2 bg-yellow-500/10 border-b border-yellow-500/20 flex-shrink-0">
                <PauseCircle className="w-3.5 h-3.5 text-yellow-400 flex-shrink-0" />
                <p className="text-xs text-yellow-300 flex-1">Paused — type a command below, then Resume</p>
              </div>
            )}
            {/* Human-needed banner */}
            {humanNeeded && !twoFAProgress && (
              <div className="flex items-start gap-2 px-3 py-2.5 bg-yellow-500/15 border-b border-yellow-500/30 flex-shrink-0">
                <AlertTriangle className="w-3.5 h-3.5 text-yellow-400 flex-shrink-0 mt-0.5" />
                <p className="text-xs text-yellow-300 flex-1 selectable">{humanNeeded.reason}</p>
                <button onClick={handleResume} className="px-2.5 py-1 text-xxs font-semibold bg-yellow-500/20 border border-yellow-500/30 text-yellow-300 rounded hover:bg-yellow-500/30 transition-colors no-drag-region flex-shrink-0">Resume</button>
              </div>
            )}
            {/* 2FA live countdown banner */}
            {twoFAProgress && (() => {
              const secs = Math.ceil(twoFAProgress.remainingMs / 1_000)
              const isPhase1 = twoFAProgress.phase === 'phase1'
              const colorClass =
                secs <= 10 ? 'bg-red-500/15 border-red-500/30 text-red-300' :
                secs <= 30 ? 'bg-yellow-500/15 border-yellow-500/30 text-yellow-300' :
                'bg-cyan-500/10 border-cyan-500/20 text-cyan-300'
              const dotClass =
                secs <= 10 ? 'bg-red-400' :
                secs <= 30 ? 'bg-yellow-400' :
                'bg-cyan-400'
              return (
                <div className={`flex items-center gap-2 px-3 py-2 border-b flex-shrink-0 ${colorClass}`}>
                  <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 animate-pulse ${dotClass}`} />
                  <span className="text-xs flex-1 truncate">
                    {isPhase1 ? twoFAProgress.twoFAMethod : 'Redirect settling'}
                    {' — '}
                    {twoFAProgress.phase === 'phase1' ? 'waiting for approval' : 'loading page'}
                  </span>
                  <span className={`text-xs font-mono font-semibold flex-shrink-0 tabular-nums ${
                    secs <= 10 ? 'text-red-300' : secs <= 30 ? 'text-yellow-300' : 'text-cyan-300'
                  }`}>
                    {secs}s
                  </span>
                </div>
              )
            })()}
            {/* Memory strip */}
            {taskMemory && (taskMemory.notes.length > 0 || taskMemory.lastStablePageDescription) && (
              <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border-default bg-bg-secondary/60 flex-shrink-0">
                <Brain className="w-3 h-3 text-purple-400 flex-shrink-0" />
                <p className="text-xxs text-text-tertiary truncate flex-1 selectable">
                  {taskMemory.notes.slice(-1)[0] ?? taskMemory.lastStablePageDescription}
                </p>
                {taskMemory.loginState === 'logged_in' && <span className="text-xxs text-emerald-400 flex-shrink-0">auth ✓</span>}
              </div>
            )}
            {/* Execution Plan */}
            {currentPlan && (
              <div className="border-b border-border-default px-3 pt-2.5 pb-2 flex flex-col min-h-0" style={{ maxHeight: '40%' }}>
                <div className="flex items-center gap-2 mb-2 flex-shrink-0">
                  <ListChecks className="w-3.5 h-3.5 text-accent-cyan flex-shrink-0" />
                  <span className="text-xxs font-semibold text-text-secondary uppercase tracking-wide flex-1">Execution Plan</span>
                  <span className="text-xxs font-mono text-accent-cyan">{doneSteps}/{currentPlan.totalSteps}</span>
                </div>
                <div className="h-1 bg-bg-tertiary rounded-full mb-2.5 overflow-hidden flex-shrink-0">
                  <div className="h-full bg-accent-cyan rounded-full transition-all duration-500" style={{ width: `${(doneSteps / Math.max(currentPlan.totalSteps, 1)) * 100}%` }} />
                </div>
                <div className="space-y-1 overflow-y-auto min-h-0">
                  {currentPlan.steps.map(step => (
                    <div key={step.index} className={cn('flex items-start gap-1.5', step.status === 'active' ? 'opacity-100' : step.status === 'done' ? 'opacity-40' : 'opacity-25')}>
                      {step.status === 'done'
                        ? <Check className="w-2.5 h-2.5 text-emerald-400 flex-shrink-0 mt-0.5" />
                        : step.status === 'active'
                          ? <ChevronRight className="w-2.5 h-2.5 text-accent-cyan flex-shrink-0 mt-0.5" />
                          : <span className="w-2.5 h-2.5 flex items-center justify-center flex-shrink-0 mt-0.5"><span className="w-1 h-1 rounded-full bg-text-tertiary block" /></span>}
                      <p className={cn('text-xxs leading-relaxed selectable', step.status === 'active' ? 'text-accent-cyan' : 'text-text-tertiary')}>
                        {step.description}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {/* Activity Feed */}
            <div className="flex-shrink-0 px-3 pt-2.5 pb-1 flex items-center gap-1.5">
              <span className="text-xxs font-semibold text-text-secondary uppercase tracking-wide">⚡ Activity Feed</span>
              {isRunning && <span className="w-1.5 h-1.5 rounded-full bg-accent-cyan animate-pulse flex-shrink-0" />}
              {visibleSteps.length > 0 && <span className="text-xxs text-text-tertiary ml-auto">{visibleSteps.length} actions</span>}
            </div>
            <div ref={stepLogRef} className="flex-1 overflow-y-auto px-3 pb-3 min-h-0">
              {visibleSteps.length === 0 && !isRunning && (
                <p className="text-xxs text-text-tertiary py-2 text-center">Steps will appear here during a run</p>
              )}
              {isRunning && visibleSteps.length === 0 && (
                <div className="flex items-center gap-1.5 py-2">
                  <Loader className="w-3 h-3 text-accent-cyan animate-spin" />
                  <span className="text-xxs text-text-tertiary">Starting…</span>
                </div>
              )}
              {visibleSteps.map(({ step, idx }) => <StepLogItem key={idx} step={step} />)}
            </div>
            {/* Mid-task user message */}
            {(isRunning || isPaused) && (
              <div className="flex gap-2 px-3 py-2 border-t border-border-default flex-shrink-0">
                <input
                  type="text"
                  value={userMsg}
                  onChange={e => setUserMsg(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleSendUserMessage()}
                  placeholder={isPaused ? 'Type a command or task edit, then Resume…' : 'Send a message to the agent…'}
                  spellCheck={true}
                  autoCorrect="on"
                  autoCapitalize="sentences"
                  className="flex-1 bg-bg-tertiary border border-border-default rounded-lg px-3 py-1.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan transition-colors no-drag-region"
                />
                <button
                  onClick={handleSendUserMessage}
                  disabled={!userMsg.trim()}
                  className="px-3 py-1.5 bg-accent-cyan hover:bg-cyan-300 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg text-bg-primary text-sm font-medium transition-colors no-drag-region"
                >
                  Send
                </button>
              </div>
            )}
            {/* Task failure learning panel */}
            {showFailurePanel && taskError && (
              <TaskFailureLearningPanel
                errorMessage={taskError}
                task={task}
                onDismiss={() => setShowFailurePanel(false)}
              />
            )}
            {/* Outcome card */}
            {outcomeText && outcomeStatus && (
              <div className={cn('flex-shrink-0 mx-3 mb-3 rounded-md border-l-2 px-3 py-2.5 bg-bg-tertiary', outcomeStatus === 'completed' ? 'border-emerald-500' : 'border-red-500')}>
                <div className="flex items-center gap-1.5 mb-1">
                  {outcomeStatus === 'completed'
                    ? <CheckCircle className="w-3 h-3 text-emerald-400 flex-shrink-0" />
                    : <XCircle className="w-3 h-3 text-red-400 flex-shrink-0" />}
                  <span className="text-xxs font-semibold text-text-secondary uppercase tracking-wide">Outcome</span>
                </div>
                <p className="text-xs text-text-primary leading-relaxed selectable">{outcomeText}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
