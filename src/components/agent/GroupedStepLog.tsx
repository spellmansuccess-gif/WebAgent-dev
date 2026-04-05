import React, { useMemo, useEffect, useState } from 'react'
import { ChevronRight, ChevronDown, Check } from 'lucide-react'
import type { BrowserStep, ExecutionPlan } from '../../types/global'
import { StepLogItem } from '../common/StepLogItem'
import { cn } from '../../lib/utils'

interface StepGroup {
  key: string
  planStepIndex: number | null
  steps: BrowserStep[]
}

interface GroupedStepLogProps {
  steps: BrowserStep[]
  plan: ExecutionPlan | null
  isRunning: boolean
  stepLogRef: React.RefObject<HTMLDivElement>
}

export function GroupedStepLog({ steps, plan, isRunning, stepLogRef }: GroupedStepLogProps): React.JSX.Element {
  const groups = useMemo<StepGroup[]>(() => {
    const result: StepGroup[] = []
    for (const step of steps) {
      if (step.type === 'screenshot') continue
      const idx = step.planStepIndex ?? null
      const last = result[result.length - 1]
      if (last && last.planStepIndex === idx) {
        last.steps.push(step)
      } else {
        result.push({
          key: idx === null ? 'pre-plan' : `step-${idx}`,
          planStepIndex: idx,
          steps: [step],
        })
      }
    }
    return result
  }, [steps])

  // Collapsed state: auto-collapse done groups, keep active/pending expanded
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const planStatusKey = plan ? plan.steps.map(s => s.status).join(',') : ''

  useEffect(() => {
    if (!plan) return
    setCollapsed(prev => {
      const next = new Set(prev)
      plan.steps.forEach((s, i) => {
        const key = `step-${i}`
        if (s.status === 'done') next.add(key)
        else next.delete(key)
      })
      return next
    })
  }, [planStatusKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleCollapse = (key: string) => {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // No plan yet — flat list
  if (!plan) {
    const allVisible = steps.filter(s => s.type !== 'screenshot')
    return (
      <div ref={stepLogRef} className="flex-1 overflow-y-auto px-3 pb-3 min-h-0">
        {allVisible.length === 0 && !isRunning && (
          <p className="text-[11px] text-text-tertiary py-4 text-center">Steps will appear here during a run</p>
        )}
        {allVisible.map((step, idx) => <StepLogItem key={idx} step={step} />)}
      </div>
    )
  }

  return (
    <div ref={stepLogRef} className="flex-1 overflow-y-auto min-h-0">
      {groups.map(group => {
        const isCollapsed = collapsed.has(group.key)
        const planStep = group.planStepIndex !== null ? plan.steps[group.planStepIndex] : null
        const isDone = planStep?.status === 'done'
        const isActive = planStep?.status === 'active'
        const callCount = group.steps.filter(s => s.type !== 'thinking_delta' && s.type !== 'thinking').length

        return (
          <div key={group.key} className="border-b border-border-subtle/50 last:border-0">
            {/* Group header */}
            <button
              onClick={() => toggleCollapse(group.key)}
              className={cn(
                'w-full flex items-center gap-2 px-3 py-2 text-left transition-colors no-drag-region',
                isActive
                  ? 'bg-accent-cyan/5 hover:bg-accent-cyan/8'
                  : 'hover:bg-bg-secondary'
              )}
            >
              {isCollapsed
                ? <ChevronRight className="w-3 h-3 text-text-tertiary flex-shrink-0" />
                : <ChevronDown className="w-3 h-3 text-text-tertiary flex-shrink-0" />
              }

              {/* Step status icon */}
              {isDone ? (
                <Check className="w-3 h-3 text-emerald-400 flex-shrink-0" />
              ) : isActive ? (
                <span className="w-2 h-2 rounded-full bg-accent-cyan animate-pulse flex-shrink-0" />
              ) : group.planStepIndex === null ? (
                <span className="w-2 h-2 rounded-full bg-text-tertiary/40 flex-shrink-0" />
              ) : (
                <span className="w-2 h-2 rounded-full bg-text-tertiary/25 flex-shrink-0" />
              )}

              {/* Step label */}
              <span className={cn(
                'flex-1 text-xs font-medium truncate',
                isActive ? 'text-accent-cyan' : isDone ? 'text-text-tertiary' : 'text-text-secondary'
              )}>
                {planStep
                  ? `Step ${(group.planStepIndex ?? 0) + 1} — ${planStep.description}`
                  : 'Initializing'}
              </span>

              {/* Call count badge */}
              {callCount > 0 && (
                <span className="text-[10px] text-text-tertiary flex-shrink-0 tabular-nums">
                  {callCount} {callCount === 1 ? 'call' : 'calls'}
                </span>
              )}
            </button>

            {/* Group steps */}
            {!isCollapsed && (
              <div className="pl-6 pr-3 pb-1.5">
                {group.steps.map((step, idx) => (
                  <StepLogItem key={idx} step={step} />
                ))}
              </div>
            )}
          </div>
        )
      })}

      {groups.length === 0 && !isRunning && (
        <p className="text-[11px] text-text-tertiary py-4 text-center px-3">Steps will appear here during a run</p>
      )}
    </div>
  )
}
