import React, { useEffect, useState, useCallback, useRef } from 'react'
import {
  Workflow, Plus, Play, Trash2, Bot, CheckSquare, GitBranch,
  Clock, Bell, Wand2, ChevronDown, X, ChevronRight,
  AlertCircle, CheckCircle2, Loader2, Sparkles, TrendingUp, Settings2
} from 'lucide-react'
import { useWorkflowStore } from '../../store/workflow.store'
import type { WorkflowStep, WorkflowRun, WorkflowStepRun, AgentConfig, Workflow as WorkflowType } from '../../types/global'

// ── Helpers ────────────────────────────────────────────────────

function formatDuration(start: string, end: string): string {
  if (!start || !end) return ''
  const ms = new Date(end).getTime() - new Date(start).getTime()
  if (ms < 1000) return `${ms}ms`
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`
}

function relativeTime(ts: string): string {
  if (!ts) return ''
  const diff = Date.now() - new Date(ts).getTime()
  if (diff < 60000) return 'just now'
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`
  return `${Math.floor(diff / 86400000)}d ago`
}

const STEP_TYPE_LABELS: Record<string, string> = {
  agent: 'Agent', task: 'Task', condition: 'Condition',
  delay: 'Delay', notify: 'Notify', transform: 'Transform'
}

function StepIcon({ type, className = '' }: { type: string; className?: string }) {
  const cls = `w-4 h-4 ${className}`
  switch (type) {
    case 'agent':     return <Bot className={cls} />
    case 'task':      return <CheckSquare className={cls} />
    case 'condition': return <GitBranch className={cls} />
    case 'delay':     return <Clock className={cls} />
    case 'notify':    return <Bell className={cls} />
    case 'transform': return <Wand2 className={cls} />
    default:          return <Workflow className={cls} />
  }
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    running:   'bg-cyan-400/10 text-cyan-400 border border-cyan-400/20',
    completed: 'bg-emerald-400/10 text-emerald-400 border border-emerald-400/20',
    failed:    'bg-red-400/10 text-red-400 border border-red-400/20',
    cancelled: 'bg-zinc-400/10 text-zinc-400 border border-zinc-400/20',
    pending:   'bg-zinc-400/10 text-zinc-400 border border-zinc-400/20',
    skipped:   'bg-yellow-400/10 text-yellow-400 border border-yellow-400/20',
  }
  return (
    <span className={`text-xs px-1.5 py-0.5 rounded-md font-medium ${map[status] ?? map.pending}`}>
      {status}
    </span>
  )
}

function stepConfigSummary(step: WorkflowStep): string {
  try {
    const c = JSON.parse(step.config)
    switch (step.type) {
      case 'agent':     return c.prompt ? `"${String(c.prompt).slice(0, 50)}${c.prompt.length > 50 ? '…' : ''}"` : ''
      case 'task':      return c.title ?? ''
      case 'condition': return c.expression ?? ''
      case 'delay':     return c.duration_ms ? `${(c.duration_ms / 1000).toFixed(0)}s` : ''
      case 'notify':    return c.message ?? ''
      case 'transform': return c.expression ?? ''
      default:          return ''
    }
  } catch {
    return ''
  }
}

// ── Step config form ───────────────────────────────────────────

interface StepFormProps {
  step: WorkflowStep
  agents: AgentConfig[]
  onSave: (config: string) => void
}

function StepConfigForm({ step, agents, onSave }: StepFormProps) {
  const [cfg, setCfg] = useState<Record<string, unknown>>(() => {
    try { return JSON.parse(step.config) } catch { return {} }
  })

  function update(key: string, value: unknown) {
    const next = { ...cfg, [key]: value }
    setCfg(next)
    onSave(JSON.stringify(next))
  }

  const inputCls = 'w-full bg-bg-primary border border-border-default rounded-lg px-3 py-1.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan/50'
  const labelCls = 'block text-xs text-text-tertiary mb-1'

  switch (step.type) {
    case 'agent':
      return (
        <div className="space-y-2">
          <div>
            <label className={labelCls}>Agent</label>
            <select
              className={inputCls}
              value={(cfg.agent_id as string) ?? ''}
              onChange={(e) => update('agent_id', e.target.value)}
            >
              <option value="">— select agent —</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Prompt (use {'{{varName}}'} for variables)</label>
            <textarea
              className={`${inputCls} min-h-[60px] resize-y`}
              value={(cfg.prompt as string) ?? ''}
              onChange={(e) => update('prompt', e.target.value)}
              placeholder="Enter the task prompt..."
            />
          </div>
          <div>
            <label className={labelCls}>Output variable name</label>
            <input
              className={inputCls}
              value={(cfg.output_var as string) ?? ''}
              onChange={(e) => update('output_var', e.target.value)}
              placeholder="agent_output"
            />
          </div>
        </div>
      )
    case 'task':
      return (
        <div className="space-y-2">
          <div>
            <label className={labelCls}>Title</label>
            <input className={inputCls} value={(cfg.title as string) ?? ''} onChange={(e) => update('title', e.target.value)} placeholder="Task title" />
          </div>
          <div>
            <label className={labelCls}>Priority</label>
            <select className={inputCls} value={(cfg.priority as string) ?? 'medium'} onChange={(e) => update('priority', e.target.value)}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm text-text-secondary cursor-pointer">
            <input type="checkbox" checked={!!cfg.wait_for_completion} onChange={(e) => update('wait_for_completion', e.target.checked)} />
            Wait for task completion
          </label>
        </div>
      )
    case 'condition':
      return (
        <div className="space-y-2">
          <div>
            <label className={labelCls}>Expression (JS) — use {'{{varName}}'}</label>
            <input className={inputCls} value={(cfg.expression as string) ?? ''} onChange={(e) => update('expression', e.target.value)} placeholder="{{count}} > 5" />
          </div>
          <p className="text-xs text-text-tertiary">Result stored as <code className="text-accent-cyan">condition_result</code></p>
        </div>
      )
    case 'delay':
      return (
        <div>
          <label className={labelCls}>Duration (seconds)</label>
          <input
            className={inputCls}
            type="number"
            min={1}
            value={cfg.duration_ms ? Math.round((cfg.duration_ms as number) / 1000) : ''}
            onChange={(e) => update('duration_ms', Number(e.target.value) * 1000)}
            placeholder="5"
          />
        </div>
      )
    case 'notify':
      return (
        <div>
          <label className={labelCls}>Message (use {'{{varName}}'})</label>
          <textarea className={`${inputCls} min-h-[60px] resize-y`} value={(cfg.message as string) ?? ''} onChange={(e) => update('message', e.target.value)} placeholder="Hello {{name}}!" />
        </div>
      )
    case 'transform':
      return (
        <div className="space-y-2">
          <div>
            <label className={labelCls}>Expression (JS) — use {'{{varName}}'}</label>
            <input className={inputCls} value={(cfg.expression as string) ?? ''} onChange={(e) => update('expression', e.target.value)} placeholder="{{text}}.toUpperCase()" />
          </div>
          <div>
            <label className={labelCls}>Output variable name</label>
            <input className={inputCls} value={(cfg.output_var as string) ?? ''} onChange={(e) => update('output_var', e.target.value)} placeholder="result" />
          </div>
        </div>
      )
    default:
      return <p className="text-xs text-text-tertiary">No config for this step type.</p>
  }
}

// ── Input schema editor ────────────────────────────────────────

interface SchemaField { name: string; type: string; required: boolean }

function InputSchemaEditor({ schema, onChange }: { schema: string; onChange: (s: string) => void }) {
  const [fields, setFields] = useState<SchemaField[]>(() => {
    try { return JSON.parse(schema) } catch { return [] }
  })

  function update(next: SchemaField[]) {
    setFields(next)
    onChange(JSON.stringify(next))
  }

  return (
    <div className="space-y-2">
      {fields.map((f, i) => (
        <div key={i} className="flex items-center gap-2">
          <input
            className="flex-1 bg-bg-primary border border-border-default rounded-lg px-2 py-1 text-xs text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan/50"
            value={f.name}
            onChange={(e) => { const n = [...fields]; n[i] = { ...n[i], name: e.target.value }; update(n) }}
            placeholder="variable name"
          />
          <select
            className="bg-bg-primary border border-border-default rounded-lg px-2 py-1 text-xs text-text-primary focus:outline-none focus:border-accent-cyan/50"
            value={f.type}
            onChange={(e) => { const n = [...fields]; n[i] = { ...n[i], type: e.target.value }; update(n) }}
          >
            <option value="string">string</option>
            <option value="number">number</option>
            <option value="boolean">boolean</option>
          </select>
          <label className="flex items-center gap-1 text-xs text-text-tertiary">
            <input type="checkbox" checked={f.required} onChange={(e) => { const n = [...fields]; n[i] = { ...n[i], required: e.target.checked }; update(n) }} />
            req
          </label>
          <button onClick={() => update(fields.filter((_, j) => j !== i))} className="text-text-tertiary hover:text-red-400 transition-colors">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      <button
        onClick={() => update([...fields, { name: '', type: 'string', required: false }])}
        className="text-xs text-accent-cyan hover:text-cyan-300 transition-colors flex items-center gap-1"
      >
        <Plus className="w-3 h-3" /> Add input
      </button>
    </div>
  )
}

// ── Run inputs modal ───────────────────────────────────────────

function RunInputsModal({
  schema,
  onRun,
  onClose,
}: {
  schema: string
  onRun: (inputs: Record<string, unknown>) => void
  onClose: () => void
}) {
  const fields: Array<{ name: string; type: string; required: boolean; default?: unknown }> = (() => {
    try { return JSON.parse(schema) } catch { return [] }
  })()

  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {}
    fields.forEach((f) => { init[f.name] = String(f.default ?? '') })
    return init
  })

  if (fields.length === 0) {
    onRun({})
    return null
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="bg-bg-secondary rounded-2xl border border-border-default p-6 w-full max-w-sm space-y-4 shadow-2xl">
        <h2 className="text-base font-semibold text-text-primary">Run Workflow</h2>
        <div className="space-y-3">
          {fields.map((f) => (
            <div key={f.name}>
              <label className="block text-xs text-text-tertiary mb-1">
                {f.name} <span className="text-text-tertiary">({f.type})</span>
                {f.required && <span className="text-red-400 ml-1">*</span>}
              </label>
              <input
                className="w-full bg-bg-primary border border-border-default rounded-lg px-3 py-1.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan/50"
                value={values[f.name] ?? ''}
                onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
              />
            </div>
          ))}
        </div>
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="px-4 py-1.5 rounded-lg text-sm text-text-secondary hover:text-text-primary transition-colors">Cancel</button>
          <button
            onClick={() => {
              const inputs: Record<string, unknown> = {}
              fields.forEach((f) => { inputs[f.name] = f.type === 'number' ? Number(values[f.name]) : f.type === 'boolean' ? values[f.name] === 'true' : values[f.name] })
              onRun(inputs)
            }}
            className="px-4 py-1.5 rounded-lg text-sm bg-accent-cyan/10 text-accent-cyan border border-accent-cyan/20 hover:bg-accent-cyan/20 transition-colors"
          >
            Run
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Pipeline step ──────────────────────────────────────────────

function PipelineStep({
  step,
  agents,
  stepNumber,
  onDelete,
  onRefresh,
}: {
  step: WorkflowStep
  agents: AgentConfig[]
  stepNumber: number
  onDelete: (id: string) => void
  onRefresh: () => Promise<void>
}) {
  const [showOptions, setShowOptions] = useState(false)
  const [isEditingLabel, setIsEditingLabel] = useState(false)
  const [labelValue, setLabelValue] = useState(step.label)
  const optionsRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (optionsRef.current && !optionsRef.current.contains(e.target as Node)) {
        setShowOptions(false)
      }
    }
    if (showOptions) document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showOptions])

  async function saveLabel() {
    if (labelValue !== step.label) {
      await window.api.updateWorkflowStep(step.id, { label: labelValue })
      await onRefresh()
    }
    setIsEditingLabel(false)
  }

  async function updateConfig(config: string) {
    await window.api.updateWorkflowStep(step.id, { config })
  }

  async function updateOnFailure(on_failure: string) {
    await window.api.updateWorkflowStep(step.id, { on_failure })
    await onRefresh()
  }

  return (
    <div className="bg-bg-secondary rounded-xl border border-border-default overflow-hidden">
      {/* Header row */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border-default/40">
        <span className="text-xs text-text-tertiary w-4 text-right flex-shrink-0">{stepNumber}</span>
        <StepIcon type={step.type} className="text-accent-cyan flex-shrink-0" />
        <span className="text-xs px-1.5 py-0.5 rounded bg-zinc-800 text-text-tertiary flex-shrink-0">
          {STEP_TYPE_LABELS[step.type]}
        </span>
        {isEditingLabel ? (
          <input
            autoFocus
            className="flex-1 bg-bg-primary border border-accent-cyan/50 rounded px-2 py-0.5 text-sm text-text-primary focus:outline-none"
            value={labelValue}
            onChange={(e) => setLabelValue(e.target.value)}
            onBlur={saveLabel}
            onKeyDown={(e) => { if (e.key === 'Enter') saveLabel(); if (e.key === 'Escape') { setLabelValue(step.label); setIsEditingLabel(false) } }}
          />
        ) : (
          <span
            className="flex-1 text-sm text-text-primary truncate cursor-text hover:text-accent-cyan transition-colors"
            onClick={() => { setLabelValue(step.label); setIsEditingLabel(true) }}
            title="Click to edit label"
          >
            {step.label}
          </span>
        )}
        <button
          onClick={() => onDelete(step.id)}
          className="p-1 text-text-tertiary hover:text-red-400 transition-colors flex-shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Config form — always visible */}
      <div className="px-3 py-3">
        <StepConfigForm key={step.id} step={step} agents={agents} onSave={updateConfig} />
      </div>

      {/* Options toggle */}
      <div className="px-3 pb-3" ref={optionsRef}>
        <button
          onClick={() => setShowOptions(!showOptions)}
          className="flex items-center gap-1 text-xs text-text-tertiary hover:text-text-secondary transition-colors"
        >
          <Settings2 className="w-3 h-3" />
          Options
          <ChevronDown className={`w-3 h-3 transition-transform ${showOptions ? 'rotate-180' : ''}`} />
        </button>
        {showOptions && (
          <div className="mt-2 p-3 bg-bg-primary rounded-lg border border-border-default">
            <label className="block text-xs text-text-tertiary mb-1">On failure</label>
            <select
              className="w-full bg-bg-secondary border border-border-default rounded-lg px-2 py-1 text-xs text-text-primary focus:outline-none focus:border-accent-cyan/50"
              value={step.on_failure}
              onChange={(e) => updateOnFailure(e.target.value)}
            >
              <option value="stop">Stop workflow</option>
              <option value="skip">Skip step</option>
              <option value="retry">Retry once</option>
            </select>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Add step bar ───────────────────────────────────────────────

const SECONDARY_STEP_TYPES = ['delay', 'condition', 'notify', 'transform'] as const

function AddStepBar({ onAdd }: { onAdd: (type: string) => void }) {
  return (
    <div className="rounded-xl border border-dashed border-border-default p-3">
      <button
        onClick={() => onAdd('agent')}
        className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-accent-cyan/10 text-accent-cyan border border-accent-cyan/20 hover:bg-accent-cyan/20 transition-colors text-sm font-medium mb-2.5"
      >
        <Bot className="w-4 h-4" />
        + Agent Step
      </button>
      <div className="flex items-center justify-center gap-1 flex-wrap">
        {SECONDARY_STEP_TYPES.map((t) => (
          <button
            key={t}
            onClick={() => onAdd(t)}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs text-text-tertiary hover:text-text-secondary hover:bg-zinc-800/50 transition-colors"
          >
            <StepIcon type={t} />
            {STEP_TYPE_LABELS[t]}
          </button>
        ))}
      </div>
    </div>
  )
}

// ── Pipeline view ──────────────────────────────────────────────

function PipelineView({
  workflowId,
  steps,
  agents,
  onRefreshSteps,
}: {
  workflowId: string
  steps: WorkflowStep[]
  agents: AgentConfig[]
  onRefreshSteps: () => Promise<void>
}) {
  const endRef = useRef<HTMLDivElement>(null)

  async function addStep(type: string) {
    await window.api.addWorkflowStep(workflowId, {
      type,
      label: STEP_TYPE_LABELS[type] ?? type,
      config: '{}',
      on_failure: 'stop',
    })
    await onRefreshSteps()
    setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 100)
  }

  async function deleteStep(id: string) {
    await window.api.deleteWorkflowStep(id)
    const remaining = steps.filter((s) => s.id !== id).sort((a, b) => a.step_order - b.step_order)
    if (remaining.length > 0) {
      await window.api.reorderWorkflowSteps(workflowId, remaining.map((s) => s.id))
    }
    await onRefreshSteps()
  }

  const sorted = [...steps].sort((a, b) => a.step_order - b.step_order)

  if (sorted.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <Bot className="w-10 h-10 text-text-tertiary mb-3" />
        <p className="text-sm text-text-tertiary mb-5">No steps yet — add one to get started</p>
        <button
          onClick={() => addStep('agent')}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-medium bg-accent-cyan/10 text-accent-cyan border border-accent-cyan/20 hover:bg-accent-cyan/20 transition-colors"
        >
          <Plus className="w-4 h-4" />
          Add Agent Step
        </button>
      </div>
    )
  }

  return (
    <div>
      {sorted.map((step, idx) => (
        <React.Fragment key={step.id}>
          <PipelineStep
            step={step}
            agents={agents}
            stepNumber={idx + 1}
            onDelete={deleteStep}
            onRefresh={onRefreshSteps}
          />
          {idx < sorted.length - 1 && (
            <div className="flex justify-center py-1">
              <div className="flex flex-col items-center text-text-tertiary/40">
                <div className="w-px h-2 bg-border-default" />
                <ChevronDown className="w-3.5 h-3.5" />
              </div>
            </div>
          )}
        </React.Fragment>
      ))}
      <div className="mt-3" ref={endRef}>
        <AddStepBar onAdd={addStep} />
      </div>
    </div>
  )
}

// ── Run history section ────────────────────────────────────────

function RunHistorySection({
  runs,
  isRunning,
  activeStepRuns,
  steps,
  onCancel,
}: {
  runs: WorkflowRun[]
  isRunning: boolean
  activeStepRuns: WorkflowStepRun[]
  steps: WorkflowStep[]
  onCancel: () => void
}) {
  const [isExpanded, setIsExpanded] = useState(runs.length > 0 || isRunning)
  const [expandedRun, setExpandedRun] = useState<string | null>(null)
  const [stepRuns, setStepRuns] = useState<Record<string, WorkflowStepRun[]>>({})

  useEffect(() => {
    if (isRunning) setIsExpanded(true)
  }, [isRunning])

  async function loadStepRuns(runId: string) {
    if (stepRuns[runId]) return
    const data = await window.api.getWorkflowStepRuns(runId) as WorkflowStepRun[]
    setStepRuns((prev) => ({ ...prev, [runId]: data }))
  }

  function toggleRun(runId: string) {
    if (expandedRun === runId) {
      setExpandedRun(null)
    } else {
      setExpandedRun(runId)
      loadStepRuns(runId)
    }
  }

  const sortedSteps = [...steps].sort((a, b) => a.step_order - b.step_order)

  return (
    <div className="mt-6 border-t border-border-default pt-4">
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="flex items-center gap-2 text-sm font-medium text-text-secondary hover:text-text-primary transition-colors w-full text-left mb-1"
      >
        <ChevronRight className={`w-4 h-4 transition-transform flex-shrink-0 ${isExpanded ? 'rotate-90' : ''}`} />
        Runs{runs.length > 0 ? ` (${runs.length})` : ''}
        {isRunning && <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-cyan ml-auto" />}
      </button>

      {isExpanded && (
        <div className="mt-3 space-y-2">
          {/* Live running state */}
          {isRunning && (
            <div className="space-y-2">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs text-text-tertiary flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-cyan" />
                  Workflow running…
                </span>
                <button
                  onClick={onCancel}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs bg-red-400/10 text-red-400 border border-red-400/20 hover:bg-red-400/20 transition-colors"
                >
                  <X className="w-3 h-3" />
                  Cancel
                </button>
              </div>
              <div className="space-y-1">
                {sortedSteps.map((step) => {
                  const sr = activeStepRuns.find((r) => r.step_id === step.id)
                  const status = sr?.status ?? 'pending'
                  return (
                    <div key={step.id} className="flex items-center gap-2.5 bg-bg-primary rounded-lg border border-border-default px-3 py-2">
                      <StepIcon type={step.type} className={status === 'running' ? 'text-accent-cyan' : status === 'completed' ? 'text-emerald-400' : status === 'failed' ? 'text-red-400' : 'text-text-tertiary'} />
                      <span className="flex-1 text-sm text-text-primary">{step.label}</span>
                      {status === 'running' && <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-cyan" />}
                      {status === 'completed' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                      {status === 'failed' && <AlertCircle className="w-3.5 h-3.5 text-red-400" />}
                      {status === 'pending' && <div className="w-3.5 h-3.5 rounded-full border border-border-default" />}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Run history */}
          {!isRunning && runs.length === 0 && (
            <p className="text-xs text-text-tertiary py-2">No runs yet.</p>
          )}
          {runs.map((run) => (
            <div key={run.id} className="bg-bg-primary rounded-xl border border-border-default overflow-hidden">
              <div
                className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-zinc-800/30 transition-colors"
                onClick={() => toggleRun(run.id)}
              >
                <StatusBadge status={run.status} />
                <span className="flex-1 text-xs text-text-tertiary">{relativeTime(run.started_at)}</span>
                {run.completed_at && (
                  <span className="text-xs text-text-tertiary">{formatDuration(run.started_at, run.completed_at)}</span>
                )}
                <ChevronRight className={`w-4 h-4 text-text-tertiary transition-transform ${expandedRun === run.id ? 'rotate-90' : ''}`} />
              </div>
              {expandedRun === run.id && (
                <div className="border-t border-border-default px-3 py-3 space-y-1.5">
                  {(stepRuns[run.id] ?? []).map((sr) => (
                    <div key={sr.id} className="flex items-start gap-2 text-xs">
                      <StatusBadge status={sr.status} />
                      <span className="text-text-secondary flex-1">{steps.find((s) => s.id === sr.step_id)?.label ?? sr.step_id}</span>
                      {sr.output && sr.output !== '{}' && (
                        <span className="text-text-tertiary truncate max-w-[180px]">{sr.output}</span>
                      )}
                    </div>
                  ))}
                  {run.error && (
                    <p className="text-xs text-red-400 mt-2">Error: {run.error}</p>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Advanced drawer ────────────────────────────────────────────

function AdvancedDrawer({ workflow }: { workflow: WorkflowType }) {
  const [isOpen, setIsOpen] = useState(false)
  const [description, setDescription] = useState(workflow.description)

  async function saveDescription() {
    await window.api.updateWorkflow(workflow.id, { description })
  }

  async function updateTrigger(trigger_type: string) {
    await window.api.updateWorkflow(workflow.id, { trigger_type })
  }

  return (
    <div>
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-text-tertiary hover:text-text-secondary hover:bg-zinc-800/50 transition-colors border border-border-default"
      >
        <Settings2 className="w-3.5 h-3.5" />
        Advanced
        <ChevronDown className={`w-3 h-3 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>
      {isOpen && (
        <div className="mt-3 p-4 bg-bg-secondary rounded-xl border border-border-default space-y-4">
          <div>
            <label className="block text-xs font-semibold text-text-tertiary uppercase tracking-wider mb-2">Description</label>
            <textarea
              className="w-full bg-bg-primary border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan/50 resize-none min-h-[60px]"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={saveDescription}
              placeholder="Describe what this workflow does…"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-text-tertiary uppercase tracking-wider mb-2">Trigger</label>
            <select
              className="bg-bg-primary border border-border-default rounded-lg px-3 py-1.5 text-sm text-text-primary focus:outline-none focus:border-accent-cyan/50"
              value={workflow.trigger_type}
              onChange={(e) => updateTrigger(e.target.value)}
            >
              <option value="manual">Manual</option>
              <option value="schedule">Schedule</option>
              <option value="webhook">Webhook</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-text-tertiary uppercase tracking-wider mb-2">Input Schema</label>
            <InputSchemaEditor
              schema={workflow.input_schema}
              onChange={(s) => window.api.updateWorkflow(workflow.id, { input_schema: s })}
            />
          </div>
        </div>
      )}
    </div>
  )
}

// ── Main page ──────────────────────────────────────────────────

export function WorkflowsPage() {
  const {
    workflows, selectedWorkflowId, steps, runs, isRunning, activeStepRuns,
    setWorkflows, addWorkflow, removeWorkflow, setSelectedWorkflowId,
    setSteps, setRuns, setIsRunning, setActiveStepRuns, setActiveRun, updateStepRunStatus,
  } = useWorkflowStore()

  const [search, setSearch] = useState('')
  const [agents, setAgents] = useState<AgentConfig[]>([])
  const [activeRunId, setActiveRunId] = useState<string | null>(null)
  const [showRunModal, setShowRunModal] = useState(false)
  const [isEditingName, setIsEditingName] = useState(false)
  const [nameValue, setNameValue] = useState('')
  const [learnToast, setLearnToast] = useState<{ workflowId: string; improved: boolean } | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Ref so workflow event callbacks always read the current selectedWorkflowId
  // without causing the listener effect to re-register on every selection change.
  const selectedWorkflowIdRef = useRef(selectedWorkflowId)
  useEffect(() => { selectedWorkflowIdRef.current = selectedWorkflowId }, [selectedWorkflowId])

  const selectedWorkflow = workflows.find((w) => w.id === selectedWorkflowId) ?? null

  // Load initial data
  useEffect(() => {
    window.api.getWorkflows().then((data) => setWorkflows(data as WorkflowType[])).catch(err => console.error('[WorkflowsPage] getWorkflows failed:', err))
    window.api.getAgentConfigs().then((data) => setAgents(data as AgentConfig[])).catch(err => console.error('[WorkflowsPage] getAgentConfigs failed:', err))
  }, [])

  // Listen for auto-learned workflows from agents
  useEffect(() => {
    window.api.onWorkflowLearned(async ({ workflowId, improved }) => {
      const fresh = await window.api.getWorkflows() as WorkflowType[]
      setWorkflows(fresh)
      if (workflowId === useWorkflowStore.getState().selectedWorkflowId) {
        const freshSteps = await window.api.getWorkflowSteps(workflowId) as WorkflowStep[]
        setSteps(freshSteps)
      }
      setLearnToast({ workflowId, improved })
      if (toastTimer.current) clearTimeout(toastTimer.current)
      toastTimer.current = setTimeout(() => setLearnToast(null), 4000)
    })
    return () => {
      window.api.offWorkflowLearnedListener()
      if (toastTimer.current) clearTimeout(toastTimer.current)
    }
  }, [])

  // Load steps + runs when selection changes
  useEffect(() => {
    if (!selectedWorkflowId) { setSteps([]); setRuns([]); return }
    window.api.getWorkflowSteps(selectedWorkflowId).then((data) => setSteps(data as WorkflowStep[]))
    window.api.getWorkflowRuns(selectedWorkflowId).then((data) => setRuns(data as WorkflowRun[]))
  }, [selectedWorkflowId])

  // Register workflow event listeners
  useEffect(() => {
    window.api.onWorkflowStepStarted(({ runId, stepId, stepOrder }) => {
      const prev = useWorkflowStore.getState().activeStepRuns
      const existing = prev.find((sr) => sr.step_id === stepId)
      if (existing) {
        setActiveStepRuns(prev.map((sr) => sr.step_id === stepId ? { ...sr, status: 'running' as const } : sr))
      } else {
        setActiveStepRuns([...prev, { id: `${runId}-${stepId}`, run_id: runId, step_id: stepId, step_order: stepOrder, status: 'running' as const, output: '{}', error: '', started_at: new Date().toISOString(), completed_at: '' }])
      }
    })

    window.api.onWorkflowStepCompleted(({ stepId, output }) => {
      updateStepRunStatus(stepId, 'completed', output)
    })

    window.api.onWorkflowStepFailed(({ stepId }) => {
      updateStepRunStatus(stepId, 'failed')
    })

    window.api.onWorkflowRunCompleted(async () => {
      setIsRunning(false)
      setActiveRunId(null)
      const wid = selectedWorkflowIdRef.current
      if (wid) {
        const freshRuns = await window.api.getWorkflowRuns(wid) as WorkflowRun[]
        setRuns(freshRuns)
      }
    })

    window.api.onWorkflowRunFailed(async () => {
      setIsRunning(false)
      setActiveRunId(null)
      const wid = selectedWorkflowIdRef.current
      if (wid) {
        const freshRuns = await window.api.getWorkflowRuns(wid) as WorkflowRun[]
        setRuns(freshRuns)
      }
    })

    return () => { window.api.offWorkflowListeners() }
  }, [])

  async function createWorkflow() {
    const id = await window.api.createWorkflow({ name: 'New Workflow', description: '', trigger_type: 'manual' }) as string
    const updated = await window.api.getWorkflows() as WorkflowType[]
    setWorkflows(updated)
    setSelectedWorkflowId(id)
    setIsEditingName(true)
    setNameValue('New Workflow')
  }

  async function deleteWorkflow(id: string) {
    await window.api.deleteWorkflow(id)
    removeWorkflow(id)
    if (selectedWorkflowId === id) setSelectedWorkflowId(null)
  }

  async function handleRun(workflowId: string) {
    const wf = workflows.find((w) => w.id === workflowId)
    if (!wf) return
    const fields: unknown[] = (() => { try { return JSON.parse(wf.input_schema) } catch { return [] } })()
    if (fields.length > 0) {
      setSelectedWorkflowId(workflowId)
      setShowRunModal(true)
    } else {
      await startRun(workflowId, {})
    }
  }

  async function startRun(workflowId: string, inputs: Record<string, unknown>) {
    setShowRunModal(false)
    setIsRunning(true)
    setActiveStepRuns([])
    const runId = await window.api.runWorkflow(workflowId, inputs) as string
    setActiveRunId(runId)
  }

  async function cancelRun() {
    if (activeRunId) {
      await window.api.cancelWorkflowRun(activeRunId)
      setIsRunning(false)
      setActiveRunId(null)
    }
  }

  async function saveName() {
    if (!selectedWorkflow) return
    if (nameValue.trim() && nameValue !== selectedWorkflow.name) {
      await window.api.updateWorkflow(selectedWorkflow.id, { name: nameValue.trim() })
      const updated = await window.api.getWorkflows() as WorkflowType[]
      setWorkflows(updated)
    }
    setIsEditingName(false)
  }

  const refreshSteps = useCallback(async () => {
    if (!selectedWorkflowId) return
    const data = await window.api.getWorkflowSteps(selectedWorkflowId) as WorkflowStep[]
    setSteps(data)
  }, [selectedWorkflowId])

  const filtered = workflows.filter((w) =>
    search === '' || w.name.toLowerCase().includes(search.toLowerCase())
  )

  return (
    <div className="h-full flex bg-bg-primary">
      {/* Left panel */}
      <div className="w-72 bg-bg-secondary border-r border-border-default flex flex-col flex-shrink-0">
        {/* Header */}
        <div className="px-4 py-3 border-b border-border-default flex items-center justify-between">
          <h2 className="text-sm font-semibold text-text-primary">Workflows</h2>
          <button
            onClick={createWorkflow}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-accent-cyan/10 text-accent-cyan border border-accent-cyan/20 hover:bg-accent-cyan/20 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            New
          </button>
        </div>

        {/* Search */}
        <div className="px-3 py-2 border-b border-border-default">
          <input
            className="w-full bg-bg-primary border border-border-default rounded-lg px-3 py-1.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-accent-cyan/50"
            placeholder="Search workflows…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {filtered.length === 0 && (
            <p className="text-xs text-text-tertiary text-center py-6">
              {search ? 'No results.' : 'No workflows yet.'}
            </p>
          )}
          {filtered.map((wf) => {
            const isSelected = selectedWorkflowId === wf.id
            const isJustLearned = learnToast?.workflowId === wf.id
            let triggerCfg: Record<string, unknown> = {}
            try { triggerCfg = JSON.parse(wf.trigger_config) } catch {}
            const isAutoGenerated = !!triggerCfg.auto_generated
            const wfSteps = isSelected ? steps : []
            const sortedWfSteps = [...wfSteps].sort((a, b) => a.step_order - b.step_order)
            return (
              <div
                key={wf.id}
                onClick={() => setSelectedWorkflowId(wf.id)}
                className={`group rounded-xl border p-3 cursor-pointer transition-colors ${isSelected ? 'border-accent-cyan/50 bg-accent-cyan/5' : isJustLearned ? 'border-emerald-400/50 bg-emerald-400/5' : 'border-border-default bg-bg-secondary hover:border-border-default/70 hover:bg-zinc-800/30'}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      {isAutoGenerated && <Sparkles className="w-3 h-3 text-accent-cyan flex-shrink-0" />}
                      <p className="text-sm font-medium text-text-primary truncate">{wf.name}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => handleRun(wf.id)}
                      className="p-1 rounded-lg bg-accent-cyan/10 text-accent-cyan hover:bg-accent-cyan/20 transition-colors"
                      title="Run workflow"
                    >
                      <Play className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => deleteWorkflow(wf.id)}
                      className="p-1 rounded-lg text-text-tertiary hover:text-red-400 hover:bg-red-400/10 transition-colors"
                      title="Delete"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                  {isSelected && sortedWfSteps.length > 0 ? (
                    <div className="flex items-center gap-1">
                      {sortedWfSteps.map((s) => (
                        <StepIcon key={s.id} type={s.type} className="text-text-tertiary w-3 h-3" />
                      ))}
                      <span className="text-xs text-text-tertiary ml-0.5">{sortedWfSteps.length} steps</span>
                    </div>
                  ) : (
                    <span className="text-xs text-text-tertiary">{isSelected ? '0 steps' : '…'}</span>
                  )}
                  {isAutoGenerated
                    ? <span className="text-xs px-1.5 py-0.5 rounded bg-cyan-400/10 text-accent-cyan border border-cyan-400/20">auto</span>
                    : <span className="text-xs px-1.5 py-0.5 rounded bg-zinc-800 text-text-tertiary">{wf.trigger_type}</span>
                  }
                  {isJustLearned && learnToast?.improved && (
                    <span className="text-xs text-emerald-400 flex items-center gap-0.5">
                      <TrendingUp className="w-2.5 h-2.5" /> optimized
                    </span>
                  )}
                  {isJustLearned && !learnToast?.improved && (
                    <span className="text-xs text-accent-cyan flex items-center gap-0.5">
                      <Sparkles className="w-2.5 h-2.5" /> updated
                    </span>
                  )}
                  {isRunning && isSelected && (
                    <span className="text-xs text-accent-cyan flex items-center gap-1">
                      <Loader2 className="w-2.5 h-2.5 animate-spin" />
                      running
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Right panel */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {!selectedWorkflow ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
            <Workflow className="w-12 h-12 text-text-tertiary mb-4" />
            <h3 className="text-base font-semibold text-text-primary mb-1">No workflow selected</h3>
            <p className="text-sm text-text-tertiary mb-4">Select a workflow, create one manually, or run any Agent — workflows are auto-generated and optimized after every task.</p>
            <button
              onClick={createWorkflow}
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium bg-accent-cyan/10 text-accent-cyan border border-accent-cyan/20 hover:bg-accent-cyan/20 transition-colors"
            >
              <Plus className="w-4 h-4" />
              New Workflow
            </button>
          </div>
        ) : (
          <>
            {/* Detail header */}
            <div className="px-5 py-3 border-b border-border-default flex items-center gap-3 flex-shrink-0">
              <div className="flex-1 min-w-0">
                {isEditingName ? (
                  <input
                    autoFocus
                    className="bg-transparent border-b border-accent-cyan/50 text-sm font-semibold text-text-primary focus:outline-none w-full max-w-xs"
                    value={nameValue}
                    onChange={(e) => setNameValue(e.target.value)}
                    onBlur={saveName}
                    onKeyDown={(e) => { if (e.key === 'Enter') saveName(); if (e.key === 'Escape') setIsEditingName(false) }}
                  />
                ) : (
                  <h2
                    className="text-sm font-semibold text-text-primary cursor-text hover:text-accent-cyan transition-colors truncate"
                    onClick={() => { setNameValue(selectedWorkflow.name); setIsEditingName(true) }}
                    title="Click to rename"
                  >
                    {selectedWorkflow.name}
                  </h2>
                )}
              </div>
              <AdvancedDrawer workflow={selectedWorkflow} />
              <button
                onClick={() => handleRun(selectedWorkflow.id)}
                disabled={isRunning}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-medium bg-accent-cyan/10 text-accent-cyan border border-accent-cyan/20 hover:bg-accent-cyan/20 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex-shrink-0"
              >
                {isRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                {isRunning ? 'Running…' : 'Run'}
              </button>
            </div>

            {/* Pipeline + runs */}
            <div className="flex-1 overflow-y-auto p-5">
              <PipelineView
                workflowId={selectedWorkflow.id}
                steps={steps}
                agents={agents}
                onRefreshSteps={refreshSteps}
              />
              <RunHistorySection
                runs={runs}
                isRunning={isRunning}
                activeStepRuns={activeStepRuns}
                steps={steps}
                onCancel={cancelRun}
              />
            </div>
          </>
        )}
      </div>

      {/* Run inputs modal */}
      {showRunModal && selectedWorkflow && (
        <RunInputsModal
          schema={selectedWorkflow.input_schema}
          onRun={(inputs) => startRun(selectedWorkflow.id, inputs)}
          onClose={() => setShowRunModal(false)}
        />
      )}

      {/* Workflow learned toast */}
      {learnToast && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-2xl border bg-bg-secondary border-border-default animate-in fade-in slide-in-from-bottom-2">
          {learnToast.improved
            ? <TrendingUp className="w-4 h-4 text-emerald-400 flex-shrink-0" />
            : <Sparkles className="w-4 h-4 text-accent-cyan flex-shrink-0" />
          }
          <div>
            <p className="text-sm font-medium text-text-primary">
              {learnToast.improved ? 'Workflow optimized' : 'Workflow learned'}
            </p>
            <p className="text-xs text-text-tertiary">
              {learnToast.improved
                ? 'Steps rebuilt from faster run'
                : 'New workflow added from agent run'}
            </p>
          </div>
          <button onClick={() => setLearnToast(null)} className="ml-2 text-text-tertiary hover:text-text-secondary">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}
