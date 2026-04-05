import React, { useState, useEffect } from 'react'
import { usePulseStore } from '../../store/pulse.store'
import {
  House, Bot, Monitor, Workflow, Network,
  GraduationCap, FolderKanban, CheckSquare, CalendarDays,
  Image, Wallet, Settings, ShieldCheck, Zap, Sparkles, LucideIcon
} from 'lucide-react'
import { useUIStore, type Section } from '../../store/ui.store'
import { cn } from '../../lib/utils'

interface NavItem {
  id: Section
  label: string
  icon: LucideIcon
}

const GROUP_1: NavItem[] = [
  { id: 'home',         label: 'Home',          icon: House         },
  { id: 'agent',        label: 'Agent',         icon: Bot           },
  { id: 'desktopagent', label: 'Desktop Agent', icon: Monitor       },
  { id: 'workflows',    label: 'Workflows',     icon: Workflow      },
  { id: 'codeguard',   label: 'CodeGuard',     icon: ShieldCheck   },
  { id: 'pulse',       label: 'Pulse',         icon: Zap           },
  { id: 'assistant',   label: 'Assistant',     icon: Sparkles      },
]

const GROUP_2: NavItem[] = [
  { id: 'org',          label: 'Org',           icon: Network       },
  { id: 'courses',      label: 'Courses',       icon: GraduationCap },
  { id: 'projects',     label: 'Projects',      icon: FolderKanban  },
  { id: 'todo',         label: 'To-do',         icon: CheckSquare   },
]

const GROUP_3: NavItem[] = [
  { id: 'calendar',     label: 'Calendar',      icon: CalendarDays  },
  { id: 'portfolio',    label: 'Portfolio',     icon: Image         },
  { id: 'finance',      label: 'Finance',       icon: Wallet        },
]

const SETTINGS_ITEM: NavItem = { id: 'settings', label: 'Settings', icon: Settings }

interface RailButtonProps {
  item: NavItem
  isActive: boolean
  onClick: () => void
  badge?: number
}

function RailButton({ item, isActive, onClick, badge }: RailButtonProps): React.JSX.Element {
  const [showTooltip, setShowTooltip] = useState(false)
  const Icon = item.icon

  return (
    <div className="relative flex items-center">
      <button
        onClick={onClick}
        onMouseEnter={() => setShowTooltip(true)}
        onMouseLeave={() => setShowTooltip(false)}
        className={cn(
          'w-9 h-9 rounded-xl flex items-center justify-center transition-all duration-150 no-drag-region',
          isActive
            ? 'text-cyan-400 bg-cyan-500/10 glow-cyan'
            : 'text-text-tertiary hover:text-text-primary hover:bg-bg-tertiary'
        )}
        title={item.label}
      >
        <Icon className="w-[18px] h-[18px]" strokeWidth={isActive ? 2 : 1.75} />
        {badge != null && badge > 0 && (
          <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-cyan-500 text-[8px] font-bold text-bg-primary flex items-center justify-center">
            {badge > 9 ? '9+' : badge}
          </span>
        )}
      </button>

      {/* Tooltip */}
      {showTooltip && (
        <div
          className="absolute left-12 z-50 px-2.5 py-1.5 bg-bg-elevated border border-border-default rounded-lg shadow-lg pointer-events-none whitespace-nowrap"
          style={{ animation: 'fade-in 0.1s ease-out' }}
        >
          <span className="text-xs font-medium text-text-primary">{item.label}</span>
        </div>
      )}
    </div>
  )
}

export function IconRail(): React.JSX.Element {
  const { currentSection, setCurrentSection } = useUIStore()
  const pulseUnread = usePulseStore(s => s.unreadCount)

  return (
    <aside className="w-12 glass border-r border-border-subtle flex flex-col items-center py-3 gap-1 flex-shrink-0">
      {/* Group 1 — Core */}
      <div className="flex flex-col items-center gap-1">
        {GROUP_1.map((item) => (
          <RailButton
            key={item.id}
            item={item}
            isActive={currentSection === item.id}
            onClick={() => setCurrentSection(item.id)}
            badge={item.id === 'pulse' ? pulseUnread : undefined}
          />
        ))}
      </div>

      {/* Divider */}
      <div className="w-5 h-px bg-border-default my-1.5" />

      {/* Group 2 — Workspace */}
      <div className="flex flex-col items-center gap-1">
        {GROUP_2.map((item) => (
          <RailButton
            key={item.id}
            item={item}
            isActive={
              item.id === 'org'
                ? (currentSection === 'org' || currentSection === 'teams' || currentSection === 'people')
                : currentSection === item.id
            }
            onClick={() => setCurrentSection(item.id)}
          />
        ))}
      </div>

      {/* Divider */}
      <div className="w-5 h-px bg-border-default my-1.5" />

      {/* Group 3 — Tools */}
      <div className="flex flex-col items-center gap-1">
        {GROUP_3.map((item) => (
          <RailButton
            key={item.id}
            item={item}
            isActive={currentSection === item.id}
            onClick={() => setCurrentSection(item.id)}
          />
        ))}
      </div>

      {/* Settings — pinned to bottom */}
      <div className="mt-auto">
        <RailButton
          item={SETTINGS_ITEM}
          isActive={currentSection === 'settings'}
          onClick={() => setCurrentSection('settings')}
        />
      </div>
    </aside>
  )
}
