import React from 'react'
import { Plus, Search, Trash2 } from 'lucide-react'
import { cn } from '../../lib/utils'

interface IndexPanelProps {
  title: string
  count?: number
  onAdd?: () => void
  addLabel?: string
  search?: string
  onSearch?: (value: string) => void
  searchPlaceholder?: string
  children: React.ReactNode
  headerExtra?: React.ReactNode
}

export function IndexPanel({
  title,
  count,
  onAdd,
  search,
  onSearch,
  searchPlaceholder = 'Search…',
  children,
  headerExtra,
}: IndexPanelProps): React.JSX.Element {
  return (
    <div className="flex flex-col h-full bg-bg-secondary">
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-2.5 border-b border-border-default flex-shrink-0">
        <span className="text-[10px] font-semibold text-text-tertiary uppercase tracking-widest flex-1">
          {title}
          {count !== undefined && (
            <span className="ml-1.5 text-text-tertiary/60">{count}</span>
          )}
        </span>
        {headerExtra}
        {onAdd && (
          <button
            onClick={onAdd}
            className="w-5 h-5 rounded-md flex items-center justify-center text-text-tertiary hover:text-cyan-400 hover:bg-bg-tertiary transition-colors no-drag-region"
            title="Add new"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Search */}
      {onSearch !== undefined && (
        <div className="px-2 py-2 border-b border-border-subtle flex-shrink-0">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-text-tertiary pointer-events-none" />
            <input
              value={search ?? ''}
              onChange={(e) => onSearch(e.target.value)}
              placeholder={searchPlaceholder}
              className={cn(
                'w-full h-7 bg-bg-tertiary border border-border-subtle rounded-md pl-7 pr-2.5 text-xs text-text-primary',
                'placeholder-text-tertiary focus:outline-none focus:border-cyan-500/50 focus:ring-glow transition-colors'
              )}
            />
          </div>
        </div>
      )}

      {/* List */}
      <div className="flex-1 overflow-y-auto">
        {children}
      </div>
    </div>
  )
}

/* ── Shared row component ───────────────────────────────────── */
interface PanelRowProps {
  isActive: boolean
  onClick: () => void
  children: React.ReactNode
  className?: string
  onDelete?: (e: React.MouseEvent) => void
}

export function PanelRow({ isActive, onClick, children, className, onDelete }: PanelRowProps): React.JSX.Element {
  return (
    <button
      onClick={onClick}
      className={cn(
        'w-full flex items-center gap-2.5 px-3 py-2 mx-0 rounded-lg text-left transition-colors no-drag-region group relative',
        isActive
          ? 'bg-cyan-500/10 text-cyan-400'
          : 'text-text-secondary hover:text-text-primary hover:bg-bg-tertiary',
        className
      )}
    >
      {children}
      {onDelete && (
        <div
          className="absolute right-1.5 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity p-1"
          onClick={(e) => { e.stopPropagation(); onDelete(e) }}
        >
          <Trash2 className="w-3 h-3 text-text-tertiary hover:text-red-400 transition-colors" />
        </div>
      )}
    </button>
  )
}
