import React, { useRef } from 'react'
import type { RecordedStep } from '../../../electron/services/workflowSchema'

const TOOL_ICONS: Record<string, string> = {
  click_element: '🖱',
  fill_field: '⌨',
  navigate: '🌐',
  press_key: '⌥',
  select_option: '▾',
  hover_element: '👆',
  scroll: '↕',
  default: '⚡',
}

function toolIcon(toolName: string): string {
  return TOOL_ICONS[toolName] ?? TOOL_ICONS.default
}

function stepLabel(step: RecordedStep): string {
  const input = step.toolInput as Record<string, string>
  switch (step.toolName) {
    case 'click_element': return `Click ${step.primarySelector || input.selector || '…'}`
    case 'fill_field': {
      const val = input.value === '[SENSITIVE]' ? '••••••' : (input.value || '').slice(0, 30)
      return `Type "${val}" into ${step.primarySelector || input.selector || '…'}`
    }
    case 'navigate': return `Navigate to ${input.url || step.url}`
    case 'press_key': return `Press ${input.key}`
    case 'select_option': return `Select "${input.value}" in ${step.primarySelector || '…'}`
    case 'hover_element': return `Hover ${step.primarySelector || '…'}`
    case 'scroll': return `Scroll (${input.x || 0}, ${input.y || 0})`
    default: return `${step.toolName}`
  }
}

interface Props {
  steps: RecordedStep[]
  onChange: (steps: RecordedStep[]) => void
}

export function RecordingStepEditor({ steps, onChange }: Props) {
  const dragIndex = useRef<number | null>(null)
  const dragOverIndex = useRef<number | null>(null)

  function handleDragStart(i: number) {
    dragIndex.current = i
  }

  function handleDragOver(e: React.DragEvent, i: number) {
    e.preventDefault()
    dragOverIndex.current = i
  }

  function handleDrop() {
    if (dragIndex.current === null || dragOverIndex.current === null) return
    if (dragIndex.current === dragOverIndex.current) return
    const next = [...steps]
    const [moved] = next.splice(dragIndex.current, 1)
    next.splice(dragOverIndex.current, 0, moved)
    onChange(next.map((s, i) => ({ ...s, stepNumber: i + 1 })))
    dragIndex.current = null
    dragOverIndex.current = null
  }

  function handleDelete(i: number) {
    const next = steps.filter((_, idx) => idx !== i).map((s, idx) => ({ ...s, stepNumber: idx + 1 }))
    onChange(next)
  }

  if (steps.length === 0) {
    return (
      <div className="flex items-center justify-center h-24 text-sm text-zinc-500">
        No steps recorded yet
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-1 max-h-64 overflow-y-auto pr-1">
      {steps.map((step, i) => (
        <div
          key={step.id}
          draggable
          onDragStart={() => handleDragStart(i)}
          onDragOver={(e) => handleDragOver(e, i)}
          onDrop={handleDrop}
          className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-800 cursor-grab active:cursor-grabbing group hover:border-zinc-700 transition-colors"
        >
          {/* Drag handle */}
          <span className="text-zinc-600 group-hover:text-zinc-400 select-none text-xs">⠿</span>

          {/* Step number */}
          <span className="text-xs text-zinc-600 w-5 text-right shrink-0">{step.stepNumber}</span>

          {/* Icon */}
          <span className="text-sm shrink-0">{toolIcon(step.toolName)}</span>

          {/* Label */}
          <span className="flex-1 text-xs text-zinc-300 truncate">{stepLabel(step)}</span>

          {/* Delete */}
          <button
            onClick={() => handleDelete(i)}
            className="opacity-0 group-hover:opacity-100 text-zinc-500 hover:text-red-400 transition-all text-xs px-1"
            title="Delete step"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  )
}
