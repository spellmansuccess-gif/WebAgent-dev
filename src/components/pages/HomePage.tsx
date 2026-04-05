import React, { useEffect, useState } from 'react'
import {
  Bot, Play, CheckSquare, Wallet, FolderKanban,
  CheckCircle, XCircle, Loader, Clock, Zap, TrendingUp,
  Users, UserCircle, GraduationCap, ChevronRight
} from 'lucide-react'
import { useUIStore } from '../../store/ui.store'
import type { AgentConfig, AgentRun, TodoTask, FinanceAccount, Team, Contact, Course } from '../../types/global'
import { cn } from '../../lib/utils'

function getGreeting(): string {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

function formatRelative(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

/* ── Tile wrapper ───────────────────────────────────────────── */
interface TileProps {
  children: React.ReactNode
  className?: string
  onClick?: () => void
}
function Tile({ children, className, onClick }: TileProps): React.JSX.Element {
  return (
    <div
      onClick={onClick}
      className={cn(
        'bg-bg-secondary border border-border-default rounded-2xl overflow-hidden',
        onClick && 'cursor-pointer hover:border-cyan-500/30 transition-colors',
        className
      )}
    >
      {children}
    </div>
  )
}

function TileHeader({ icon, title, action }: { icon: React.ReactNode; title: string; action?: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 px-4 pt-4 pb-2">
      {icon}
      <span className="text-xs font-semibold text-text-secondary uppercase tracking-wide flex-1">{title}</span>
      {action}
    </div>
  )
}

/* ── Agent Runs tile ────────────────────────────────────────── */
function AgentRunsTile({ agents, runs, loading }: { agents: AgentConfig[]; runs: AgentRun[]; loading: boolean }): React.JSX.Element {
  const { setCurrentSection } = useUIStore()
  const today = new Date().toDateString()
  const runsToday = runs.filter((r) => new Date(r.created_at).toDateString() === today)
  const completedToday = runsToday.filter((r) => r.status === 'completed').length
  const agentMap = new Map(agents.map((a) => [a.id, a]))

  const typeBadge: Record<string, string> = {
    browser: 'bg-blue-500/15 text-blue-400',
    desktop: 'bg-purple-500/15 text-purple-400',
    general: 'bg-zinc-500/15 text-text-tertiary',
    researcher: 'bg-amber-500/15 text-amber-400',
    coder: 'bg-emerald-500/15 text-emerald-400',
    workflow: 'bg-cyan-500/15 text-cyan-400',
  }

  return (
    <Tile onClick={() => setCurrentSection('agent')}>
      <TileHeader
        icon={<Bot className="w-4 h-4 text-cyan-400" />}
        title="Agent Runs"
        action={
          <div className="flex items-center gap-3">
            <div className="text-right">
              <p className="text-xl font-bold text-text-primary leading-none">{loading ? '…' : runsToday.length}</p>
              <p className="text-[10px] text-text-tertiary">today</p>
            </div>
            <ChevronRight className="w-3.5 h-3.5 text-text-tertiary" />
          </div>
        }
      />
      <div className="px-4 pb-4">
        {loading ? (
          <div className="flex items-center justify-center py-6">
            <Loader className="w-4 h-4 text-cyan-400 animate-spin" />
          </div>
        ) : runs.length === 0 ? (
          <div className="py-4 text-center">
            <p className="text-xs text-text-tertiary">No runs yet — run a task to see activity</p>
            <button
              onClick={(e) => { e.stopPropagation(); setCurrentSection('agent') }}
              className="mt-2 flex items-center gap-1.5 mx-auto px-3 py-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/25 text-cyan-400 rounded-lg text-xs font-medium transition-colors no-drag-region"
            >
              <Play className="w-3 h-3" /> Run Agent
            </button>
          </div>
        ) : (
          <div className="space-y-1.5 mt-1">
            {runs.slice(0, 4).map((run) => {
              const agent = agentMap.get(run.agent_id)
              return (
                <div key={run.id} className="flex items-center gap-2 py-1">
                  <div className="w-3.5 h-3.5 flex-shrink-0">
                    {run.status === 'completed' && <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />}
                    {run.status === 'error' && <XCircle className="w-3.5 h-3.5 text-red-400" />}
                    {run.status === 'running' && <Loader className="w-3.5 h-3.5 text-cyan-400 animate-spin" />}
                    {run.status === 'cancelled' && <XCircle className="w-3.5 h-3.5 text-text-tertiary" />}
                  </div>
                  <p className="flex-1 text-xs text-text-secondary truncate">{run.input}</p>
                  <span className="text-[10px] text-text-tertiary flex-shrink-0">{formatRelative(run.created_at)}</span>
                </div>
              )
            })}
            {runsToday.length > 0 && (
              <p className="text-[10px] text-text-tertiary pt-1">{completedToday} completed today</p>
            )}
          </div>
        )}
      </div>
    </Tile>
  )
}

/* ── Teams tile ─────────────────────────────────────────────── */
function TeamsTile({ loading }: { loading: boolean }): React.JSX.Element {
  const { setCurrentSection } = useUIStore()
  const [teams, setTeams] = useState<Team[]>([])

  useEffect(() => {
    window.api.getTeams().then(setTeams).catch((err) => { console.error("[HomePage] getTeams failed:", err) })
  }, [])

  return (
    <Tile onClick={() => setCurrentSection('org')}>
      <TileHeader
        icon={<Users className="w-4 h-4 text-blue-400" />}
        title="Teams"
        action={
          <div className="flex items-center gap-1.5">
            <span className="text-xl font-bold text-text-primary">{loading ? '…' : teams.length}</span>
            <ChevronRight className="w-3.5 h-3.5 text-text-tertiary" />
          </div>
        }
      />
      <div className="px-4 pb-4 space-y-1">
        {teams.slice(0, 3).map((team) => (
          <div key={team.id} className="flex items-center gap-2 py-1">
            <div className="w-5 h-5 rounded-md bg-blue-500/10 flex items-center justify-center flex-shrink-0">
              <Users className="w-3 h-3 text-blue-400" />
            </div>
            <span className="text-xs text-text-secondary truncate">{team.name}</span>
          </div>
        ))}
        {teams.length === 0 && !loading && (
          <p className="text-xs text-text-tertiary py-2">No teams yet</p>
        )}
      </div>
    </Tile>
  )
}

/* ── People tile ────────────────────────────────────────────── */
function PeopleTile({ loading }: { loading: boolean }): React.JSX.Element {
  const { setCurrentSection } = useUIStore()
  const [contacts, setContacts] = useState<Contact[]>([])

  useEffect(() => {
    window.api.getContacts().then(setContacts).catch((err) => { console.error("[HomePage] getContacts failed:", err) })
  }, [])

  const colors = ['bg-cyan-500/15 text-cyan-400', 'bg-purple-500/15 text-purple-400', 'bg-emerald-500/15 text-emerald-400', 'bg-amber-500/15 text-amber-400']

  return (
    <Tile onClick={() => setCurrentSection('org')}>
      <TileHeader
        icon={<UserCircle className="w-4 h-4 text-purple-400" />}
        title="People"
        action={
          <div className="flex items-center gap-1.5">
            <span className="text-xl font-bold text-text-primary">{loading ? '…' : contacts.length}</span>
            <ChevronRight className="w-3.5 h-3.5 text-text-tertiary" />
          </div>
        }
      />
      <div className="px-4 pb-4">
        {/* Avatar stack */}
        <div className="flex -space-x-2 mt-1">
          {contacts.slice(0, 6).map((c, i) => (
            <div
              key={c.id}
              className={cn('w-7 h-7 rounded-full border-2 border-bg-primary flex items-center justify-center text-[10px] font-bold', colors[i % colors.length])}
              title={c.name}
            >
              {c.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()}
            </div>
          ))}
          {contacts.length > 6 && (
            <div className="w-7 h-7 rounded-full border-2 border-bg-primary bg-bg-tertiary flex items-center justify-center text-[10px] text-text-tertiary font-medium">
              +{contacts.length - 6}
            </div>
          )}
        </div>
        {contacts.length === 0 && !loading && (
          <p className="text-xs text-text-tertiary py-2">No contacts yet</p>
        )}
      </div>
    </Tile>
  )
}

/* ── Courses tile ───────────────────────────────────────────── */
function CoursesTile({ loading }: { loading: boolean }): React.JSX.Element {
  const { setCurrentSection } = useUIStore()
  const [courses, setCourses] = useState<Course[]>([])

  useEffect(() => {
    window.api.getCourses().then(setCourses).catch((err) => { console.error("[HomePage] getCourses failed:", err) })
  }, [])

  const inProgress = courses.filter((c) => c.status === 'in_progress')
  const completed = courses.filter((c) => c.status === 'completed')

  return (
    <Tile onClick={() => setCurrentSection('courses')}>
      <TileHeader
        icon={<GraduationCap className="w-4 h-4 text-emerald-400" />}
        title="Courses"
        action={<ChevronRight className="w-3.5 h-3.5 text-text-tertiary" />}
      />
      <div className="px-4 pb-4">
        <div className="flex items-center gap-4 mb-3">
          <div className="text-center">
            <p className="text-xl font-bold text-text-primary">{courses.length}</p>
            <p className="text-[10px] text-text-tertiary">total</p>
          </div>
          <div className="text-center">
            <p className="text-xl font-bold text-cyan-400">{inProgress.length}</p>
            <p className="text-[10px] text-text-tertiary">active</p>
          </div>
          <div className="text-center">
            <p className="text-xl font-bold text-success">{completed.length}</p>
            <p className="text-[10px] text-text-tertiary">done</p>
          </div>
        </div>
        {/* Progress mini-bars */}
        <div className="space-y-1.5">
          {inProgress.slice(0, 3).map((course) => (
            <div key={course.id} className="flex items-center gap-2">
              <span className="text-[10px] text-text-secondary truncate flex-1">{course.title}</span>
              <div className="w-16 h-1 bg-bg-tertiary rounded-full overflow-hidden flex-shrink-0">
                <div className="h-full bg-accent-cyan rounded-full" style={{ width: `${course.progress}%` }} />
              </div>
              <span className="text-[10px] text-text-tertiary flex-shrink-0 w-7 text-right">{course.progress}%</span>
            </div>
          ))}
        </div>
        {courses.length === 0 && !loading && (
          <p className="text-xs text-text-tertiary py-1">No courses yet</p>
        )}
      </div>
    </Tile>
  )
}

/* ── Todo tile ──────────────────────────────────────────────── */
function TodoTile({ tasks, loading }: { tasks: TodoTask[]; loading: boolean }): React.JSX.Element {
  const { setCurrentSection } = useUIStore()
  const open = tasks.filter((t) => !t.completed)
  const highPriority = open.filter((t) => t.priority === 'high')
  const upcoming = open.filter((t) => t.due_date).sort((a, b) => new Date(a.due_date!).getTime() - new Date(b.due_date!).getTime())

  return (
    <Tile onClick={() => setCurrentSection('todo')}>
      <TileHeader
        icon={<CheckSquare className="w-4 h-4 text-amber-400" />}
        title="To-do"
        action={
          <div className="flex items-center gap-1.5">
            <span className="text-xl font-bold text-text-primary">{loading ? '…' : open.length}</span>
            <ChevronRight className="w-3.5 h-3.5 text-text-tertiary" />
          </div>
        }
      />
      <div className="px-4 pb-4 space-y-1.5">
        {highPriority.length > 0 && (
          <div className="flex items-center gap-1.5 text-[10px] text-danger bg-red-500/10 rounded-lg px-2 py-1">
            <span className="w-1.5 h-1.5 rounded-full bg-danger flex-shrink-0" />
            {highPriority.length} high priority
          </div>
        )}
        {upcoming.slice(0, 3).map((task) => (
          <div key={task.id} className="flex items-center gap-2 py-0.5">
            <span className="w-1.5 h-1.5 rounded-full bg-text-tertiary flex-shrink-0" />
            <span className="flex-1 text-xs text-text-secondary truncate">{task.title}</span>
            {task.due_date && (
              <span className="text-[10px] text-text-tertiary flex-shrink-0">
                {new Date(task.due_date).toLocaleDateString([], { month: 'short', day: 'numeric' })}
              </span>
            )}
          </div>
        ))}
        {open.length === 0 && !loading && (
          <p className="text-xs text-text-tertiary py-1">All caught up!</p>
        )}
      </div>
    </Tile>
  )
}

/* ── Projects tile ──────────────────────────────────────────── */
function ProjectsTile({ loading }: { loading: boolean }): React.JSX.Element {
  const { setCurrentSection } = useUIStore()
  const [projects, setProjects] = useState<Array<{ id: string; name: string; status: string }>>([])

  useEffect(() => {
    window.api.getProjects().then(setProjects).catch((err) => { console.error("[HomePage] getProjects failed:", err) })
  }, [])

  const active = projects.filter((p) => p.status === 'active').length
  const done = projects.filter((p) => p.status === 'completed').length
  const archived = projects.filter((p) => p.status === 'archived').length
  const total = projects.length || 1

  return (
    <Tile onClick={() => setCurrentSection('projects')}>
      <TileHeader
        icon={<FolderKanban className="w-4 h-4 text-cyan-400" />}
        title="Projects"
        action={<ChevronRight className="w-3.5 h-3.5 text-text-tertiary" />}
      />
      <div className="px-4 pb-4">
        <div className="flex items-center gap-3 mb-3">
          <div className="text-center">
            <p className="text-xl font-bold text-cyan-400">{active}</p>
            <p className="text-[10px] text-text-tertiary">active</p>
          </div>
          <div className="text-center">
            <p className="text-xl font-bold text-success">{done}</p>
            <p className="text-[10px] text-text-tertiary">done</p>
          </div>
          <div className="text-center">
            <p className="text-xl font-bold text-text-tertiary">{archived}</p>
            <p className="text-[10px] text-text-tertiary">archived</p>
          </div>
        </div>
        {/* Status bar */}
        {projects.length > 0 && (
          <div className="flex rounded-full overflow-hidden h-1.5 gap-px">
            {active > 0 && <div className="bg-cyan-400 transition-all" style={{ flex: active }} />}
            {done > 0 && <div className="bg-success transition-all" style={{ flex: done }} />}
            {archived > 0 && <div className="bg-text-tertiary/30 transition-all" style={{ flex: archived }} />}
          </div>
        )}
        {projects.length === 0 && !loading && (
          <p className="text-xs text-text-tertiary py-1">No projects yet</p>
        )}
      </div>
    </Tile>
  )
}

/* ── Activity Feed tile ─────────────────────────────────────── */
function ActivityFeedTile({ agents, runs, loading }: { agents: AgentConfig[]; runs: AgentRun[]; loading: boolean }): React.JSX.Element {
  const { setCurrentSection } = useUIStore()
  const agentMap = new Map(agents.map((a) => [a.id, a]))

  return (
    <Tile>
      <TileHeader
        icon={<Zap className="w-4 h-4 text-cyan-400" />}
        title="Activity Feed"
        action={
          <button
            onClick={() => setCurrentSection('agent')}
            className="flex items-center gap-1 text-[10px] text-text-tertiary hover:text-cyan-400 transition-colors no-drag-region"
          >
            View all <ChevronRight className="w-3 h-3" />
          </button>
        }
      />
      <div className="px-4 pb-4 overflow-hidden" style={{ maxHeight: 180 }}>
        {loading ? (
          <div className="flex justify-center py-6">
            <Loader className="w-4 h-4 text-cyan-400 animate-spin" />
          </div>
        ) : runs.length === 0 ? (
          <div className="py-4 text-center">
            <p className="text-xs text-text-tertiary">No activity yet</p>
          </div>
        ) : (
          <div className="space-y-2 overflow-y-auto" style={{ maxHeight: 160 }}>
            {runs.slice(0, 10).map((run) => {
              const agent = agentMap.get(run.agent_id)
              const totalTokens = (run.tokens_input ?? 0) + (run.tokens_output ?? 0)
              return (
                <div key={run.id} className="flex items-start gap-2.5">
                  <div className="mt-0.5 flex-shrink-0">
                    {run.status === 'completed' && <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />}
                    {run.status === 'error' && <XCircle className="w-3.5 h-3.5 text-red-400" />}
                    {run.status === 'running' && <Loader className="w-3.5 h-3.5 text-cyan-400 animate-spin" />}
                    {run.status === 'cancelled' && <XCircle className="w-3.5 h-3.5 text-text-tertiary" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    {agent && (
                      <span className="text-[10px] text-text-tertiary mr-1">{agent.name}</span>
                    )}
                    <p className="text-xs text-text-secondary truncate">{run.input}</p>
                    <div className="flex items-center gap-2 mt-0.5">
                      {totalTokens > 0 && (
                        <span className="text-[10px] text-text-tertiary flex items-center gap-0.5">
                          <TrendingUp className="w-2.5 h-2.5" />{totalTokens.toLocaleString()} tok
                        </span>
                      )}
                      {run.latency_ms > 0 && (
                        <span className="text-[10px] text-text-tertiary">{formatDuration(run.latency_ms)}</span>
                      )}
                    </div>
                  </div>
                  <span className="text-[10px] text-text-tertiary flex-shrink-0 flex items-center gap-1">
                    <Clock className="w-2.5 h-2.5" />{formatRelative(run.created_at)}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </Tile>
  )
}

/* ── Main HomePage ──────────────────────────────────────────── */
export function HomePage(): React.JSX.Element {
  const { setCurrentSection } = useUIStore()

  const [agents, setAgents] = useState<AgentConfig[]>([])
  const [recentRuns, setRecentRuns] = useState<AgentRun[]>([])
  const [tasks, setTasks] = useState<TodoTask[]>([])
  const [accounts, setAccounts] = useState<FinanceAccount[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function load() {
      try {
        const [a, r, t, acc] = await Promise.all([
          window.api.getAgentConfigs(),
          window.api.getRecentRuns(),
          window.api.getTasks(),
          window.api.getFinanceAccounts(),
        ])
        setAgents(a)
        setRecentRuns(r)
        setTasks(t)
        setAccounts(acc)
      } catch (err) {
        console.error('[HomePage] load error:', err)
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  const netBalance = accounts.reduce((sum, a) => sum + a.balance, 0)
  const formatMoney = (n: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n)

  return (
    <div className="flex flex-col h-full bg-bg-primary overflow-y-auto animate-fade-in">
      {/* Greeting header */}
      <div className="px-6 pt-5 pb-3 flex-shrink-0">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-text-primary">{getGreeting()}</h1>
            <p className="text-xs text-text-tertiary mt-0.5">
              {new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {loading ? (
              <Loader className="w-3.5 h-3.5 text-cyan-400 animate-spin" />
            ) : (
              <>
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span className="text-xs text-text-secondary">WebAgent ready</span>
              </>
            )}
            {!loading && accounts.length > 0 && (
              <button
                onClick={() => setCurrentSection('finance')}
                className="ml-3 flex items-center gap-1.5 px-3 py-1 rounded-lg bg-bg-secondary border border-border-default text-xs text-text-secondary hover:text-text-primary hover:border-cyan-500/30 transition-colors no-drag-region"
              >
                <Wallet className="w-3.5 h-3.5 text-purple-400" />
                {formatMoney(netBalance)}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Bento grid */}
      <div className="flex-1 px-6 pb-6 min-h-0">
        <div className="grid grid-cols-4 gap-3 h-full" style={{ gridTemplateRows: 'auto auto auto' }}>

          {/* Row 1: Agent Runs (col-span-2) | Teams | People */}
          <div className="col-span-2">
            <AgentRunsTile agents={agents} runs={recentRuns} loading={loading} />
          </div>
          <div className="col-span-1">
            <TeamsTile loading={loading} />
          </div>
          <div className="col-span-1">
            <PeopleTile loading={loading} />
          </div>

          {/* Row 2: Courses (col-span-3) | Todo */}
          <div className="col-span-3">
            <CoursesTile loading={loading} />
          </div>
          <div className="col-span-1">
            <TodoTile tasks={tasks} loading={loading} />
          </div>

          {/* Row 3: Projects | Activity Feed (col-span-3) */}
          <div className="col-span-1">
            <ProjectsTile loading={loading} />
          </div>
          <div className="col-span-3">
            <ActivityFeedTile agents={agents} runs={recentRuns} loading={loading} />
          </div>

        </div>
      </div>
    </div>
  )
}
