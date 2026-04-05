import React from 'react'
import { House, Bot, Monitor, Workflow, Users, UserCircle, GraduationCap, FolderKanban, CheckSquare, CalendarDays, Image, Wallet, Settings } from 'lucide-react'
import { useUIStore, type Section } from '../../store/ui.store'
import { SidebarItem } from './SidebarItem'
import { LucideIcon } from 'lucide-react'

const NAV_ITEMS: Array<{ id: Section; label: string; icon: LucideIcon }> = [
  { id: 'home',         label: 'Home',          icon: House        },
  { id: 'agent',        label: 'Agent',         icon: Bot          },
  { id: 'desktopagent', label: 'Desktop Agent', icon: Monitor      },
  { id: 'workflows',    label: 'Workflows',     icon: Workflow     },
  { id: 'teams',        label: 'Teams',         icon: Users        },
  { id: 'people',       label: 'People',        icon: UserCircle   },
  { id: 'courses',      label: 'Courses',       icon: GraduationCap },
  { id: 'projects',     label: 'Projects',      icon: FolderKanban },
  { id: 'todo',         label: 'To-do',         icon: CheckSquare  },
  { id: 'calendar',     label: 'Calendar',      icon: CalendarDays },
  { id: 'portfolio',    label: 'Portfolio',     icon: Image        },
  { id: 'finance',      label: 'Finance',       icon: Wallet       },
  { id: 'settings',     label: 'Settings',      icon: Settings     },
]

export function Sidebar(): React.JSX.Element {
  const { currentSection, setCurrentSection } = useUIStore()

  return (
    <aside className="w-56 bg-bg-secondary border-r border-border-default flex flex-col flex-shrink-0">
      {/* App wordmark */}
      <div className="px-4 py-3 border-b border-border-default">
        <span className="text-sm font-semibold text-text-primary tracking-wide select-none">
          Web<span className="text-accent-cyan">Agent</span>
        </span>
      </div>

      {/* Navigation */}
      <nav className="flex-1 p-2 space-y-0.5 overflow-y-auto">
        {NAV_ITEMS.map((item) => (
          <SidebarItem
            key={item.id}
            icon={item.icon}
            label={item.label}
            isActive={currentSection === item.id}
            onClick={() => setCurrentSection(item.id)}
          />
        ))}
      </nav>

      {/* Footer */}
      <div className="p-3 border-t border-border-default">
        <span className="text-xs text-text-tertiary select-none">v1.0.0</span>
      </div>
    </aside>
  )
}
