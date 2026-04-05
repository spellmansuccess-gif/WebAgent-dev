import React from 'react'
import type { BrowserStep } from '../../types/global'
import { StepIcon } from './StepIcon'

export function StepLogItem({ step }: { step: BrowserStep }): React.JSX.Element | null {
  if (step.type === 'screenshot') return null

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

  const dataStr = typeof step.data === 'string' ? step.data : JSON.stringify(step.data)
  const EXPANDED_TYPES = new Set(['thinking', 'thinking_delta', 'complete', 'extract_content', 'agent_reply', 'outcome', 'recovery'])
  const charLimit = EXPANDED_TYPES.has(step.type) ? 400 : 80
  const preview = dataStr.length > charLimit ? dataStr.slice(0, charLimit) + '…' : dataStr
  const isThinking = step.type === 'thinking' || step.type === 'thinking_delta'

  return (
    <div className="flex items-start gap-1.5 py-1 border-b border-border-default/30 last:border-0">
      <StepIcon type={step.type} />
      <div className="flex-1 min-w-0">
        <span className="text-xxs font-semibold text-text-secondary uppercase tracking-wide">
          {step.type.replace(/_/g, ' ')}
        </span>
        {preview && (
          <p className={`text-xxs leading-relaxed mt-0.5 selectable ${isThinking ? 'text-text-tertiary italic' : 'text-text-secondary'}`}>{preview}</p>
        )}
      </div>
    </div>
  )
}
