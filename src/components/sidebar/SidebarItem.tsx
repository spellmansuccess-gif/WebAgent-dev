import React from 'react'
import { LucideIcon } from 'lucide-react'
import { cn } from '../../lib/utils'

interface SidebarItemProps {
  icon: LucideIcon
  label: string
  isActive: boolean
  onClick: () => void
}

export function SidebarItem({ icon: Icon, label, isActive, onClick }: SidebarItemProps): React.JSX.Element {
  return (
    <button
      onClick={onClick}
      className={cn(
        'w-full flex items-center gap-3 px-3 py-2 rounded-md text-sm transition-all duration-150 select-none no-drag-region',
        isActive
          ? 'bg-amber-500/10 text-accent-cyan shadow-[inset_0_0_0_1px_rgba(245,158,11,0.15)]'
          : 'text-text-secondary hover:bg-bg-tertiary hover:text-text-primary'
      )}
    >
      <Icon
        className={cn(
          'w-4 h-4 flex-shrink-0 transition-colors',
          isActive ? 'text-accent-cyan' : 'text-text-tertiary'
        )}
      />
      <span className="truncate font-medium">{label}</span>
      {isActive && (
        <span className="ml-auto w-1.5 h-1.5 rounded-full bg-accent-cyan flex-shrink-0 animate-pulse-glow" />
      )}
    </button>
  )
}
