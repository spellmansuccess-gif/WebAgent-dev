import React, { useEffect, useState } from 'react'
import { TitleBar } from './components/layout/TitleBar'
import { IconRail } from './components/layout/IconRail'
import { HomePage } from './components/pages/HomePage'
import { WebAutomationAgent } from './components/pages/WebAutomationAgent'
import { OrgPage } from './components/pages/OrgPage'
import { CoursesIndexPanel, CoursesContent } from './components/pages/CoursesPage'
import { ProjectsIndexPanel, ProjectsContent } from './components/pages/ProjectsPage'
import { TodoIndexPanel, TodoContent } from './components/pages/TodoPage'
import { SettingsPage } from './components/pages/SettingsPage'
import { DesktopAgentPage } from './components/pages/DesktopAgentPage'
import { CalendarPage } from './components/pages/CalendarPage'
import { PortfolioPage } from './components/pages/PortfolioPage'
import { FinancePage } from './components/pages/FinancePage'
import { WorkflowsPage } from './components/pages/WorkflowsPage'
import { CodeGuardIndexPanel, CodeGuardContent } from './components/pages/CodeGuardPage'
import { PulseIndexPanel, PulseContent } from './components/pages/PulsePage'
import { AssistantIndexPanel, AssistantContent } from './components/pages/AssistantPage'
import { useUIStore, type Section } from './store/ui.store'
import { GlobalReplanOverlay } from './components/GlobalReplanOverlay'

// Sections that get the three-column (index panel + content) layout
const SPLIT_SECTIONS: Section[] = ['courses', 'projects', 'todo', 'codeguard', 'pulse', 'assistant']

function App(): React.JSX.Element {
  const { currentSection } = useUIStore()

  // Per-section selected item ID — reset when section changes
  const [selectedId, setSelectedId] = useState<string | null>(null)
  useEffect(() => { setSelectedId(null) }, [currentSection])

  const isSplit = SPLIT_SECTIONS.includes(currentSection)
  const isHome = currentSection === 'home'

  function renderIndexPanel(): React.JSX.Element | null {
    switch (currentSection) {
      case 'org':
      case 'teams':
      case 'people':   return null  // OrgPage renders its own internal layout
      case 'courses':   return <CoursesIndexPanel   selectedId={selectedId} onSelect={setSelectedId} />
      case 'projects':  return <ProjectsIndexPanel  selectedId={selectedId} onSelect={setSelectedId} />
      case 'todo':      return <TodoIndexPanel      selectedId={selectedId} onSelect={setSelectedId} />
      case 'codeguard': return <CodeGuardIndexPanel selectedId={selectedId} onSelect={setSelectedId} />
      case 'pulse':     return <PulseIndexPanel selectedId={selectedId} onSelect={setSelectedId} />
      case 'assistant': return <AssistantIndexPanel selectedId={selectedId} onSelect={setSelectedId} />
      default:          return null
    }
  }

  function renderContent(): React.JSX.Element {
    switch (currentSection) {
      case 'home':         return <HomePage />
      case 'agent':        return <WebAutomationAgent />
      case 'desktopagent': return <DesktopAgentPage />
      case 'workflows':    return <WorkflowsPage />
      case 'org':
      case 'teams':
      case 'people':       return <OrgPage initialTab={currentSection === 'people' ? 'people' : 'teams'} />
      case 'courses':      return <CoursesContent  selectedId={selectedId} onCreated={setSelectedId} />
      case 'projects':     return <ProjectsContent selectedId={selectedId} onCreated={setSelectedId} />
      case 'todo':         return <TodoContent      selectedId={selectedId} onCreated={setSelectedId} />
      case 'codeguard':    return <CodeGuardContent selectedId={selectedId} />
      case 'pulse':        return <PulseContent selectedId={selectedId} />
      case 'assistant':    return <AssistantContent selectedId={selectedId} />
      case 'calendar':     return <CalendarPage />
      case 'portfolio':    return <PortfolioPage />
      case 'finance':      return <FinancePage />
      case 'settings':     return <SettingsPage />
      default:             return <HomePage />
    }
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-bg-primary text-text-primary overflow-hidden relative">
      {/* Background gradient orbs */}
      <div className="absolute inset-0 pointer-events-none z-0 overflow-hidden" aria-hidden>
        <div className="absolute bottom-0 left-0 w-[600px] h-[600px]" style={{ background: 'radial-gradient(600px circle, rgba(6,182,212,0.06), transparent)' }} />
        <div className="absolute top-0 right-0 w-[500px] h-[500px]" style={{ background: 'radial-gradient(500px circle, rgba(167,139,250,0.05), transparent)' }} />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px]" style={{ background: 'radial-gradient(800px circle, rgba(59,130,246,0.03), transparent)' }} />
      </div>
      <TitleBar />
      <div className="flex flex-1 overflow-hidden relative z-10">
        {/* 48px icon rail */}
        <IconRail />

        {/* Home: full-width across both middle columns */}
        {isHome ? (
          <main className="flex-1 overflow-hidden">
            <HomePage />
          </main>
        ) : isSplit ? (
          <>
            {/* 260px index panel */}
            <div className="w-[260px] flex-shrink-0 border-r border-border-default overflow-hidden">
              {renderIndexPanel()}
            </div>
            {/* Flex-1 content pane */}
            <main className="flex-1 overflow-hidden">
              {renderContent()}
            </main>
          </>
        ) : (
          /* Full-width content for non-split sections */
          <main className="flex-1 overflow-hidden">
            {renderContent()}
          </main>
        )}
      </div>
      <GlobalReplanOverlay />
    </div>
  )
}

export default App
