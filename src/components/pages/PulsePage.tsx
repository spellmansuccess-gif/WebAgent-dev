import React, { useEffect, useState } from 'react'
import {
  Zap, Play, Loader, Trash2, CheckCircle2, XCircle, Clock,
  AlertTriangle, GitBranch, Package, Brain, GitCommitHorizontal,
  Bot, Monitor, ShieldCheck, ExternalLink, DollarSign, ChevronRight, Eraser, ListChecks,
} from 'lucide-react'
import { usePulseStore } from '../../store/pulse.store'
import type { PulseFinding, PulseCreditStats } from '../../types/global'
import { cn } from '../../lib/utils'
import { IndexPanel } from '../layout/IndexPanel'

// ── Helpers ───────────────────────────────────────────────────

function sourceIcon(source: string): React.ReactNode {
  switch (source) {
    case 'github':         return <GitBranch className="w-3.5 h-3.5" />
    case 'npm':            return <Package className="w-3.5 h-3.5" />
    case 'ai_research':    return <Brain className="w-3.5 h-3.5" />
    case 'git_regression': return <GitCommitHorizontal className="w-3.5 h-3.5" />
    case 'npm_audit':      return <ShieldCheck className="w-3.5 h-3.5" />
    case 'error_pattern':  return <AlertTriangle className="w-3.5 h-3.5" />
    case 'changelog':      return <Zap className="w-3.5 h-3.5" />
    default:               return <Zap className="w-3.5 h-3.5" />
  }
}

function sourceColor(source: string): string {
  switch (source) {
    case 'github':         return 'text-text-secondary bg-bg-tertiary'
    case 'npm':            return 'text-red-400 bg-red-500/10'
    case 'ai_research':    return 'text-purple-400 bg-purple-500/10'
    case 'git_regression': return 'text-amber-400 bg-amber-500/10'
    case 'npm_audit':      return 'text-red-500 bg-red-500/15'
    case 'error_pattern':  return 'text-orange-400 bg-orange-500/10'
    case 'changelog':      return 'text-cyan-400 bg-cyan-500/10'
    default:               return 'text-cyan-400 bg-cyan-500/10'
  }
}

function relevanceDots(score: number): React.ReactNode {
  return (
    <div className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map(i => (
        <span key={i} className={cn('w-1.5 h-1.5 rounded-full', i <= score ? 'bg-cyan-400' : 'bg-bg-tertiary')} />
      ))}
    </div>
  )
}

function statusBadge(status: string): { text: string; cls: string } {
  switch (status) {
    case 'applied':   return { text: 'Applied', cls: 'text-emerald-400 bg-emerald-500/10' }
    case 'dismissed': return { text: 'Dismissed', cls: 'text-text-tertiary bg-bg-tertiary' }
    case 'read':      return { text: 'Read', cls: 'text-text-secondary bg-bg-tertiary' }
    default:          return { text: 'New', cls: 'text-cyan-400 bg-cyan-500/10' }
  }
}

type FilterId = 'all' | 'new' | 'applied' | 'dismissed' | 'github' | 'npm' | 'ai_research' | 'git_regression' | 'npm_audit' | 'error_pattern'
const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'new', label: 'New' },
  { id: 'npm_audit', label: 'Security' },
  { id: 'error_pattern', label: 'Errors' },
  { id: 'github', label: 'GitHub' },
  { id: 'npm', label: 'npm' },
  { id: 'ai_research', label: 'AI' },
  { id: 'git_regression', label: 'Git' },
]

function filterFindings(findings: PulseFinding[], filter: FilterId): PulseFinding[] {
  switch (filter) {
    case 'new':            return findings.filter(f => f.status === 'new')
    case 'applied':        return findings.filter(f => f.status === 'applied')
    case 'dismissed':      return findings.filter(f => f.status === 'dismissed')
    case 'github':         return findings.filter(f => f.source === 'github')
    case 'npm':            return findings.filter(f => f.source === 'npm')
    case 'ai_research':    return findings.filter(f => f.source === 'ai_research')
    case 'git_regression': return findings.filter(f => f.source === 'git_regression')
    case 'npm_audit':      return findings.filter(f => f.source === 'npm_audit')
    case 'error_pattern':  return findings.filter(f => f.source === 'error_pattern')
    default:               return findings
  }
}

// ── Credit Card ───────────────────────────────────────────────

function CreditCard({ label, stats }: { label: string; stats: { cost: number; tokensIn: number; tokensOut: number; runs: number } }): React.JSX.Element {
  return (
    <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
      <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-2">{label}</p>
      <p className="text-lg font-bold text-cyan-400">${stats.cost.toFixed(4)}</p>
      <div className="flex gap-4 mt-2 text-[10px] text-text-tertiary">
        <span>{stats.runs} runs</span>
        <span>{(stats.tokensIn / 1000).toFixed(1)}k in</span>
        <span>{(stats.tokensOut / 1000).toFixed(1)}k out</span>
      </div>
    </div>
  )
}

// ── Cost History Chart ─────────────────────────────────────────

function CostHistoryChart(): React.JSX.Element {
  const [history, setHistory] = useState<Array<{ date: string; cost: number; runs: number }>>([])
  useEffect(() => {
    (window.api as any).pulseGetCreditHistory?.(14).then((h: any[]) => setHistory(h ?? [])).catch(() => {})
  }, [])
  if (history.length < 2) return <></>
  const maxCost = Math.max(...history.map(h => h.cost), 0.001)
  return (
    <div className="bg-bg-secondary border border-border-default rounded-xl p-4 mt-4">
      <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-3">Daily Cost (Last 14 Days)</p>
      <div className="flex items-end gap-1 h-24">
        {history.map((day, i) => (
          <div key={i} className="flex-1 flex flex-col items-center gap-0.5">
            <div className="w-full bg-cyan-500/20 rounded-t relative" style={{ height: `${Math.max(2, (day.cost / maxCost) * 80)}px` }}>
              <div className="absolute inset-0 bg-cyan-500/60 rounded-t" style={{ height: `${Math.max(2, (day.cost / maxCost) * 80)}px` }} />
            </div>
            <span className="text-[7px] text-text-tertiary">{day.date.slice(5)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Trends Panel ──────────────────────────────────────────────

function TrendsPanel(): React.JSX.Element {
  const [trends, setTrends] = useState<Array<{ package: string; frequency: string; signal: string }>>([])
  useEffect(() => {
    (window.api as any).pulseGetTrends?.().then((t: any[]) => setTrends(t ?? [])).catch(() => {})
  }, [])
  if (trends.length === 0) return <></>
  return (
    <div className="bg-bg-secondary border border-border-default rounded-xl p-4 mt-4">
      <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-3">Update Frequency Trends</p>
      <div className="space-y-1.5">
        {trends.slice(0, 8).map((t, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className={cn('text-[9px] font-semibold px-1.5 py-0.5 rounded',
              t.signal === 'important' ? 'bg-amber-500/10 text-amber-400' :
              t.signal === 'noisy' ? 'bg-bg-tertiary text-text-tertiary' :
              'bg-cyan-500/10 text-cyan-400'
            )}>
              {t.signal === 'important' ? 'RARE' : t.signal === 'noisy' ? 'NOISY' : 'NORMAL'}
            </span>
            <span className="text-xs text-text-secondary flex-1 truncate">{t.package}</span>
            <span className="text-[10px] text-text-tertiary">{t.frequency}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Index Panel ───────────────────────────────────────────────

export function PulseIndexPanel({
  selectedId,
  onSelect,
}: {
  selectedId: string | null
  onSelect: (id: string | null) => void
}): React.JSX.Element {
  const {
    findings, loading, activeFilter, checkInProgress, checkError, activeTab,
    setFindings, setLoading, setActiveFilter, setCheckInProgress, setCheckError,
    setActiveTab, addCheck, updateCheck, setCreditStats, setCreditsLoading, removeFinding, setUnreadCount,
  } = usePulseStore()

  // Load data on mount + auto-check
  useEffect(() => {
    async function load() {
      setLoading(true)
      try {
        const f = await window.api.pulseGetFindings()
        setFindings(f)
        setUnreadCount(f.filter((x: any) => x.status === 'new').length)
        // Auto-check on launch
        const checkId = await window.api.pulseCheckOnLaunch()
        if (checkId) {
          setCheckInProgress(true)
          addCheck({ id: checkId, check_type: 'launch', status: 'running', findings_count: 0, error: '', started_at: new Date().toISOString(), completed_at: '' })
        }
      } catch (err) { console.error('[Pulse] load error:', err) }
      finally { setLoading(false) }
    }
    load()
  }, [])

  // Load credits
  useEffect(() => {
    if (activeTab === 'credits') {
      setCreditsLoading(true)
      window.api.pulseGetCreditStats().then(setCreditStats).catch(() => {}).finally(() => setCreditsLoading(false))
    }
  }, [activeTab])

  // Event listeners
  useEffect(() => {
    window.api.onPulseCheckProgress(() => {})
    window.api.onPulseCheckComplete(async ({ findingsCount, summary }) => {
      setCheckInProgress(false)
      try {
        const f = await window.api.pulseGetFindings()
        setFindings(f)
        setUnreadCount(f.filter((x: any) => x.status === 'new').length)
      } catch {}
    })
    // Background monitoring badge
    window.api.onPulseNewFindings?.(({ count }) => {
      setUnreadCount(prev => prev + count)
    })
    return () => { window.api.offPulseListeners() }
  }, [])

  async function handleRunCheck() {
    if (checkInProgress) return
    setCheckInProgress(true)
    setCheckError(null)
    try {
      const checkId = await window.api.pulseRunCheck('manual')
      addCheck({ id: checkId, check_type: 'manual', status: 'running', findings_count: 0, error: '', started_at: new Date().toISOString(), completed_at: '' })
    } catch (err) {
      setCheckInProgress(false)
      setCheckError(err instanceof Error ? err.message : String(err))
    }
  }

  const [applyAllProgress, setApplyAllProgress] = useState<{ current: number; total: number; applied: number; failed: number } | null>(null)

  async function handleApplyAll() {
    const patchable = findings.filter(f => f.status === 'new' && f.affected_file && f.old_text && f.new_text)
    if (patchable.length === 0) return
    setApplyAllProgress({ current: 0, total: patchable.length, applied: 0, failed: 0 })
    let applied = 0, failed = 0
    for (let i = 0; i < patchable.length; i++) {
      setApplyAllProgress({ current: i + 1, total: patchable.length, applied, failed })
      try {
        const result = await window.api.pulseApplyPatch(patchable[i].id)
        if (result.success) { applied++; updateFinding(patchable[i].id, { status: 'applied' }) }
        else failed++
      } catch { failed++ }
    }
    setApplyAllProgress({ current: patchable.length, total: patchable.length, applied, failed })
    try { const f = await window.api.pulseGetFindings(); setFindings(f); setUnreadCount(f.filter((x: any) => x.status === 'new').length) } catch {}
    setTimeout(() => setApplyAllProgress(null), 5000)
  }

  async function handleClearAll() {
    for (const f of findings) {
      try { await window.api.pulseDismissFinding(f.id) } catch {}
    }
    setFindings([])
    onSelect(null)
  }

  async function handleDeleteFinding(e: React.MouseEvent, id: string) {
    e.stopPropagation()
    try { await window.api.pulseDismissFinding(id) } catch {}
    removeFinding(id)
  }

  const filtered = filterFindings(findings, activeFilter)
  const newCount = findings.filter(f => f.status === 'new').length

  return (
    <IndexPanel
      title="Pulse"
      count={newCount}
      headerExtra={
        <div className="flex items-center gap-1">
          <button
            onClick={handleRunCheck}
            disabled={checkInProgress}
            className={cn(
              'flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold transition-all no-drag-region',
              checkInProgress ? 'bg-cyan-500/20 text-cyan-300 cursor-not-allowed animate-pulse' : 'bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25'
            )}
          >
            {checkInProgress ? <Loader className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
            {checkInProgress ? 'Checking…' : 'Check'}
          </button>
          {findings.some(f => f.status === 'new' && f.affected_file && f.old_text && f.new_text) && (
            <button onClick={handleApplyAll} className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 transition-all no-drag-region" title="Apply all patches">
              <ListChecks className="w-3 h-3" /> All
            </button>
          )}
          {findings.length > 0 && (
            <button onClick={handleClearAll} className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold text-text-tertiary hover:text-red-400 hover:bg-red-500/10 transition-all no-drag-region" title="Clear all findings">
              <Eraser className="w-3 h-3" />
            </button>
          )}
        </div>
      }
    >
      {/* Apply All progress bar */}
      {applyAllProgress && (
        <div className="mx-2 mt-2 px-3 py-2 rounded-lg bg-bg-secondary border border-border-default flex-shrink-0">
          <div className="flex items-center gap-2 mb-1">
            <Loader className="w-3 h-3 animate-spin text-cyan-400" />
            <span className="text-[10px] text-text-secondary">
              Applying {applyAllProgress.current}/{applyAllProgress.total}…
              {applyAllProgress.applied > 0 && <span className="text-emerald-400 ml-1">{applyAllProgress.applied} done</span>}
              {applyAllProgress.failed > 0 && <span className="text-red-400 ml-1">{applyAllProgress.failed} failed</span>}
            </span>
          </div>
          <div className="h-1 bg-bg-tertiary rounded-full overflow-hidden">
            <div className="h-full bg-cyan-500 rounded-full transition-all" style={{ width: `${(applyAllProgress.current / applyAllProgress.total) * 100}%` }} />
          </div>
        </div>
      )}

      {/* Tab switcher */}
      <div className="flex gap-1 px-2 pt-2 pb-1 flex-shrink-0">
        <button onClick={() => setActiveTab('feed')} className={cn('px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors no-drag-region', activeTab === 'feed' ? 'bg-cyan-500/15 text-cyan-400' : 'text-text-tertiary hover:text-text-secondary')}>
          Feed
        </button>
        <button onClick={() => setActiveTab('credits')} className={cn('px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors no-drag-region', activeTab === 'credits' ? 'bg-cyan-500/15 text-cyan-400' : 'text-text-tertiary hover:text-text-secondary')}>
          Credits
        </button>
      </div>

      {activeTab === 'feed' && (
        <>
          {/* Error */}
          {checkError && (
            <div className="mx-2 mt-1 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/20 flex-shrink-0">
              <p className="text-[10px] text-red-300">{checkError}</p>
            </div>
          )}

          {/* Filters */}
          <div className="flex flex-wrap gap-1 px-2 pt-1 pb-1 flex-shrink-0">
            {FILTERS.map(f => (
              <button key={f.id} onClick={() => setActiveFilter(f.id)} className={cn(
                'px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors no-drag-region',
                activeFilter === f.id ? 'bg-cyan-500/15 text-cyan-400' : 'text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary'
              )}>{f.label}</button>
            ))}
          </div>

          {/* Findings list */}
          {loading ? (
            <div className="flex justify-center py-8"><Loader className="w-4 h-4 text-cyan-400 animate-spin" /></div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 gap-2">
              <Zap className="w-7 h-7 text-text-tertiary" />
              <p className="text-xs text-text-tertiary text-center px-4">
                {findings.length === 0 ? 'Run a check to discover updates' : 'No findings match this filter'}
              </p>
            </div>
          ) : (
            <div className="p-1.5 space-y-0.5">
              {filtered.sort((a, b) => b.relevance - a.relevance).map(finding => {
                const badge = statusBadge(finding.status)
                const hasPatch = !!(finding.affected_file && finding.old_text && finding.new_text && finding.status === 'new')
                return (
                  <button key={finding.id} onClick={() => onSelect(finding.id)} className={cn(
                    'w-full flex items-start gap-2 px-2.5 py-2 rounded-lg text-left transition-colors no-drag-region group relative',
                    selectedId === finding.id ? 'bg-cyan-500/10' : hasPatch ? 'bg-emerald-500/5 hover:bg-emerald-500/10 border border-emerald-500/10' : 'hover:bg-bg-tertiary'
                  )}>
                    <span className={cn('w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0', sourceColor(finding.source))}>
                      {sourceIcon(finding.source)}
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className={cn('text-xs font-medium leading-snug truncate', selectedId === finding.id ? 'text-cyan-400' : 'text-text-primary')}>
                        {finding.title}
                      </p>
                      <div className="flex items-center gap-2 mt-0.5">
                        {relevanceDots(finding.relevance)}
                        <span className={cn('text-[9px] font-medium px-1.5 py-0.5 rounded', badge.cls)}>{badge.text}</span>
                        {hasPatch && <span className="text-[9px] text-emerald-400 font-medium">patch ready</span>}
                      </div>
                    </div>
                    <div className="absolute right-1 top-1 opacity-0 group-hover:opacity-100 transition-opacity" onClick={(e) => handleDeleteFinding(e, finding.id)}>
                      <Trash2 className="w-3 h-3 text-text-tertiary hover:text-red-400 transition-colors" />
                    </div>
                    <ChevronRight className={cn('w-3 h-3 flex-shrink-0 mt-1 group-hover:hidden', selectedId === finding.id ? 'text-cyan-400' : 'text-text-tertiary')} />
                  </button>
                )
              })}
            </div>
          )}
        </>
      )}

      {activeTab === 'credits' && (
        <div className="p-3 text-xs text-text-tertiary text-center">
          Select Credits tab to view usage details in the content pane.
        </div>
      )}
    </IndexPanel>
  )
}

// ── Content Pane ──────────────────────────────────────────────

export function PulseContent({
  selectedId,
}: {
  selectedId: string | null
}): React.JSX.Element {
  const { findings, updateFinding, activeTab, creditStats, creditsLoading, setCreditStats, setCreditsLoading } = usePulseStore()
  const [applying, setApplying] = useState(false)
  const [applyResult, setApplyResult] = useState<{ success: boolean; error?: string } | null>(null)

  const finding = findings.find(f => f.id === selectedId) ?? null

  useEffect(() => { setApplyResult(null) }, [selectedId])

  // Load credits when tab switches
  useEffect(() => {
    if (activeTab === 'credits') {
      setCreditsLoading(true)
      window.api.pulseGetCreditStats().then(setCreditStats).catch(() => {}).finally(() => setCreditsLoading(false))
    }
  }, [activeTab])

  const [npmInstallNeeded, setNpmInstallNeeded] = useState(false)
  const [npmInstalling, setNpmInstalling] = useState(false)
  const [npmResult, setNpmResult] = useState<{ success: boolean; output?: string; error?: string } | null>(null)

  const [pipelineStep, setPipelineStep] = useState<string | null>(null)
  const [pipelineSteps, setPipelineSteps] = useState<Array<{ step: string; status: string; output?: string }>>([])

  // Listen for pipeline progress
  useEffect(() => {
    (window.api as any).onPulsePipelineProgress?.((d: { step: string; message: string }) => {
      setPipelineStep(d.message)
    })
  }, [])

  async function handleApply() {
    if (!finding || applying) return
    setApplying(true)
    setNpmInstallNeeded(false)
    setNpmResult(null)
    setPipelineSteps([])
    setPipelineStep(null)
    try {
      const result = await window.api.pulseApplyPatch(finding.id)
      setApplyResult(result)
      if (result.success) {
        updateFinding(finding.id, { status: 'applied' })
        if (result.needsNpmInstall) setNpmInstallNeeded(true)
      }
    } catch (err) {
      setApplyResult({ success: false, error: err instanceof Error ? err.message : 'Unknown error' })
    }
    setApplying(false)
  }

  async function handleFullPipeline() {
    if (!finding || applying) return
    setApplying(true)
    setApplyResult(null)
    setNpmInstallNeeded(false)
    setNpmResult(null)
    setPipelineSteps([])
    setPipelineStep('Starting pipeline…')
    try {
      const result = await (window.api as any).pulseRunFullPipeline(finding.id)
      setPipelineSteps(result.steps ?? [])
      setPipelineStep(null)
      if (result.success) {
        setApplyResult({ success: true })
        updateFinding(finding.id, { status: 'applied' })
      } else {
        const lastError = result.steps?.find((s: any) => s.status === 'error')
        setApplyResult({ success: false, error: lastError?.output ?? 'Pipeline failed' })
      }
    } catch (err) {
      setApplyResult({ success: false, error: err instanceof Error ? err.message : 'Pipeline failed' })
      setPipelineStep(null)
    }
    setApplying(false)
  }

  async function handleNpmInstall() {
    setNpmInstalling(true)
    try {
      const result = await window.api.pulseRunNpmInstall()
      setNpmResult(result)
      setNpmInstallNeeded(false)
    } catch (err) {
      setNpmResult({ success: false, error: err instanceof Error ? err.message : 'Failed' })
    }
    setNpmInstalling(false)
  }

  async function handleDismiss() {
    if (!finding) return
    await window.api.pulseDismissFinding(finding.id)
    updateFinding(finding.id, { status: 'dismissed' })
  }

  const [budgetAlerts, setBudgetAlerts] = useState<Array<{ type: string; message: string }>>([])

  useEffect(() => {
    if (activeTab === 'credits') {
      window.api.pulseGetBudgetAlerts?.().then(setBudgetAlerts).catch(() => {})
    }
  }, [activeTab, creditStats])

  // Credits mode
  if (activeTab === 'credits') {
    return (
      <div className="flex flex-col h-full p-6 overflow-y-auto selectable">
        <div className="flex items-center gap-2 mb-4">
          <DollarSign className="w-5 h-5 text-cyan-400" />
          <h2 className="text-sm font-semibold text-text-primary">API Credit Usage</h2>
        </div>

        {/* Budget alerts */}
        {budgetAlerts.length > 0 && (
          <div className="space-y-2 mb-4">
            {budgetAlerts.map((a, i) => (
              <div key={i} className={cn('flex items-center gap-2 px-4 py-2.5 rounded-xl border', a.type === 'exceeded' ? 'bg-red-500/10 border-red-500/20' : 'bg-amber-500/10 border-amber-500/20')}>
                <AlertTriangle className={cn('w-4 h-4', a.type === 'exceeded' ? 'text-red-400' : 'text-amber-400')} />
                <span className={cn('text-xs font-medium', a.type === 'exceeded' ? 'text-red-300' : 'text-amber-300')}>{a.message}</span>
              </div>
            ))}
          </div>
        )}

        {creditsLoading || !creditStats ? (
          <div className="flex justify-center py-12"><Loader className="w-5 h-5 text-cyan-400 animate-spin" /></div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-3 mb-4">
              <CreditCard label="Today" stats={creditStats.today} />
              <CreditCard label="This Week" stats={creditStats.week} />
              <CreditCard label="This Month" stats={creditStats.month} />
            </div>

            {/* Cost projection */}
            {(creditStats as any).projectedMonthly > 0 && (
              <div className="bg-bg-secondary border border-border-default rounded-xl p-4 mb-4">
                <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-1">Projected Monthly Cost</p>
                <p className="text-lg font-bold text-cyan-400">${((creditStats as any).projectedMonthly ?? 0).toFixed(2)}</p>
                <p className="text-[10px] text-text-tertiary mt-1">Based on this week's usage rate</p>
              </div>
            )}

            {/* Per-model breakdown */}
            {(creditStats as any).byModel?.length > 0 && (
              <div className="bg-bg-secondary border border-border-default rounded-xl p-4 mb-4">
                <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-3">Per-Model Breakdown (30 days)</p>
                <div className="space-y-2">
                  {((creditStats as any).byModel as any[]).map((m: any) => (
                    <div key={m.model} className="flex items-center gap-3">
                      <span className={cn('text-xs font-medium px-2 py-0.5 rounded', m.model === 'opus' ? 'bg-purple-500/10 text-purple-400' : m.model === 'sonnet' ? 'bg-cyan-500/10 text-cyan-400' : 'bg-emerald-500/10 text-emerald-400')}>
                        {m.model}
                      </span>
                      <span className="text-xs font-mono text-cyan-400 flex-1">${m.cost.toFixed(4)}</span>
                      <span className="text-[10px] text-text-tertiary">{m.runs} runs</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Per-agent breakdown */}
            {creditStats.byAgent.length > 0 && (
              <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
                <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-3">Per-Agent Breakdown (30 days)</p>
                <div className="space-y-2">
                  {creditStats.byAgent.map(a => (
                    <div key={a.agent_id} className="flex items-center gap-3">
                      <span className="w-5 h-5 flex items-center justify-center text-text-tertiary">
                        {a.agent_id.includes('browser') ? <Bot className="w-3.5 h-3.5" /> :
                         a.agent_id.includes('desktop') ? <Monitor className="w-3.5 h-3.5" /> :
                         a.agent_id.includes('codeguard') ? <ShieldCheck className="w-3.5 h-3.5" /> :
                         <Zap className="w-3.5 h-3.5" />}
                      </span>
                      <span className="text-xs text-text-secondary flex-1">{a.agent_id}</span>
                      <span className="text-xs font-mono text-cyan-400">${a.cost.toFixed(4)}</span>
                      <span className="text-[10px] text-text-tertiary">{a.runs} runs</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Cost History Chart (last 14 days) */}
            <CostHistoryChart />

            {/* Trends */}
            <TrendsPanel />
          </>
        )}
      </div>
    )
  }

  // Empty state
  if (!finding) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4 text-center px-10">
        <Zap className="w-12 h-12 text-text-tertiary" strokeWidth={1.25} />
        <div>
          <p className="text-sm font-semibold text-text-secondary">Pulse</p>
          <p className="text-xs text-text-tertiary mt-1">Select a finding to view details, or run a check to discover updates.</p>
        </div>
      </div>
    )
  }

  // Finding detail
  const badge = statusBadge(finding.status)
  const hasPatch = !!(finding.affected_file && finding.old_text && finding.new_text)

  return (
    <div className="flex flex-col h-full animate-fade-in">
      {/* Header with actions */}
      <div className="mx-4 mt-4 mb-0 px-4 py-2.5 bg-bg-elevated rounded-xl border border-border-default shadow-lg flex items-center gap-3 flex-shrink-0">
        <span className={cn('w-7 h-7 rounded-lg flex items-center justify-center', sourceColor(finding.source))}>
          {sourceIcon(finding.source)}
        </span>
        <span className="text-sm font-semibold text-text-primary flex-1 truncate">{finding.title}</span>
        <span className={cn('text-[10px] font-medium px-2 py-0.5 rounded', badge.cls)}>{badge.text}</span>
        {/* Header action buttons */}
        {finding.status === 'new' && hasPatch && (
          <button onClick={handleApply} disabled={applying}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25 transition-colors no-drag-region">
            {applying ? <Loader className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
            {applying ? 'Applying…' : 'Apply'}
          </button>
        )}
        {finding.status === 'new' && (
          <button onClick={handleDismiss} className="px-2 py-1 rounded-lg text-[10px] text-text-tertiary hover:text-amber-400 hover:bg-amber-500/10 no-drag-region">
            Dismiss
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-6 selectable space-y-4">
        {/* Prominent Apply card for patchable findings */}
        {hasPatch && finding.status === 'new' && !applyResult && (
          <div className="px-4 py-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20">
            <div className="flex items-center gap-3">
              <Zap className="w-5 h-5 text-emerald-400 flex-shrink-0" />
              <div className="flex-1">
                <p className="text-xs font-semibold text-emerald-300">Update available</p>
                <p className="text-[10px] text-text-tertiary mt-0.5">Changes {finding.affected_file}</p>
              </div>
              <button onClick={handleApply} disabled={applying}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-semibold bg-bg-tertiary text-text-secondary hover:text-text-primary hover:bg-bg-secondary transition-colors no-drag-region">
                {applying && !pipelineStep ? <Loader className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
                Apply Only
              </button>
              <button onClick={handleFullPipeline} disabled={applying}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30 transition-colors no-drag-region">
                {applying && pipelineStep ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                {applying && pipelineStep ? pipelineStep : 'Apply + Install + Build'}
              </button>
            </div>
            {/* Pipeline step progress */}
            {pipelineSteps.length > 0 && (
              <div className="mt-2 ml-8 space-y-1">
                {pipelineSteps.map((s, i) => (
                  <div key={i} className="flex items-center gap-2 text-[10px]">
                    {s.status === 'done' ? <CheckCircle2 className="w-3 h-3 text-emerald-400" /> :
                     s.status === 'error' ? <XCircle className="w-3 h-3 text-red-400" /> :
                     <Clock className="w-3 h-3 text-text-tertiary" />}
                    <span className={cn(s.status === 'error' ? 'text-red-300' : 'text-text-secondary')}>{s.step}: {s.output?.slice(0, 80) ?? s.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Apply result */}
        {applyResult?.success && (
          <div className="px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              <span className="text-xs font-semibold text-emerald-300">Update applied successfully</span>
            </div>
            {finding.affected_file === 'package.json' && (
              <p className="text-[10px] text-emerald-400/70 mt-1 ml-6">Run npm install to complete the update.</p>
            )}
          </div>
        )}
        {npmInstallNeeded && (
          <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/20">
            <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0" />
            <span className="text-xs text-amber-300 flex-1">package.json was updated. Run npm install to update dependencies?</span>
            <button onClick={handleNpmInstall} disabled={npmInstalling}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25 no-drag-region">
              {npmInstalling ? <Loader className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
              {npmInstalling ? 'Installing…' : 'Run npm install'}
            </button>
            <button onClick={() => setNpmInstallNeeded(false)} className="text-[10px] text-text-tertiary hover:text-text-secondary no-drag-region">Skip</button>
          </div>
        )}
        {npmResult && (
          <div className={cn('px-4 py-3 rounded-xl border', npmResult.success ? 'bg-emerald-500/10 border-emerald-500/20' : 'bg-red-500/10 border-red-500/20')}>
            <p className={cn('text-xs', npmResult.success ? 'text-emerald-300' : 'text-red-300')}>
              {npmResult.success ? 'npm install completed successfully.' : `npm install failed: ${npmResult.error}`}
            </p>
          </div>
        )}
        {applyResult && !applyResult.success && (
          <div className="flex items-center gap-2 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20">
            <XCircle className="w-4 h-4 text-red-400" />
            <span className="text-xs text-red-300">{applyResult.error}</span>
          </div>
        )}

        {/* Relevance */}
        <div className="flex items-center gap-3">
          <span className="text-[10px] text-text-tertiary uppercase tracking-wide">Relevance</span>
          {relevanceDots(finding.relevance)}
          <span className="text-xs text-text-secondary">{finding.relevance}/5</span>
        </div>
        {finding.relevance_reason && (
          <p className="text-xs text-text-secondary italic">{finding.relevance_reason}</p>
        )}

        {/* Summary */}
        {finding.summary && (
          <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
            <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-2">Summary</p>
            <p className="text-sm text-text-secondary whitespace-pre-wrap leading-relaxed">{finding.summary}</p>
          </div>
        )}

        {/* Source URL */}
        {finding.source_url && (
          <a href={finding.source_url} target="_blank" rel="noopener noreferrer"
            className="flex items-center gap-2 text-xs text-cyan-400 hover:underline no-drag-region">
            <ExternalLink className="w-3 h-3" />
            {finding.source_url.slice(0, 80)}
          </a>
        )}

        {/* Patch diff */}
        {hasPatch && (
          <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
            <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-2">Proposed Change — {finding.affected_file}</p>
            <div className="rounded-lg overflow-hidden border border-border-default text-[10px] font-mono max-h-64 overflow-y-auto">
              {finding.old_text.split('\n').map((line, i) => (
                <span key={`o${i}`} className="px-3 py-0 block whitespace-pre-wrap break-all text-red-300 bg-red-500/10">- {line}</span>
              ))}
              {finding.new_text.split('\n').map((line, i) => (
                <span key={`n${i}`} className="px-3 py-0 block whitespace-pre-wrap break-all text-emerald-300 bg-emerald-500/10">+ {line}</span>
              ))}
            </div>
            {finding.status === 'new' && (
              <div className="flex gap-2 mt-3">
                <button onClick={handleApply} disabled={applying}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25 transition-colors no-drag-region">
                  {applying ? <Loader className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
                  Apply Patch
                </button>
                <button onClick={handleDismiss}
                  className="px-3 py-1.5 rounded-lg text-xs text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary transition-colors no-drag-region">
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )}

        {/* Security findings without patches — offer npm audit fix */}
        {!hasPatch && finding.source === 'npm_audit' && finding.status === 'new' && (
          <div className="bg-bg-secondary border border-red-500/20 rounded-xl p-4">
            <div className="flex items-center gap-3">
              <ShieldCheck className="w-5 h-5 text-red-400 flex-shrink-0" />
              <div className="flex-1">
                <p className="text-xs font-semibold text-red-300">Security vulnerability</p>
                <p className="text-[10px] text-text-tertiary mt-0.5">Click to run npm audit fix and resolve this vulnerability.</p>
              </div>
              <button onClick={handleApply} disabled={applying}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-red-500/20 text-red-400 hover:bg-red-500/30 transition-colors no-drag-region">
                {applying ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                {applying ? 'Fixing…' : 'Fix Vulnerability'}
              </button>
            </div>
          </div>
        )}

        {/* Non-patch, non-security findings — informational */}
        {!hasPatch && finding.source !== 'npm_audit' && (
          <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
            <p className="text-xs text-text-tertiary">
              {finding.status === 'applied' ? 'This update has been applied.' :
               finding.status === 'dismissed' ? 'This finding was dismissed.' :
               'This is an informational finding. No automatic code change is available — review the details above and apply changes manually if needed.'}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
