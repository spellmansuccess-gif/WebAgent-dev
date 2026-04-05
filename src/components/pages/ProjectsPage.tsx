import React, { useEffect, useState } from 'react'
import { FolderKanban, Plus, Trash2, Edit2, Check, X, Loader } from 'lucide-react'
import { useProjectsStore } from '../../store/projects.store'
import type { Project } from '../../types/global'
import { cn } from '../../lib/utils'
import { IndexPanel, PanelRow } from '../layout/IndexPanel'

type StatusFilter = 'all' | 'active' | 'completed' | 'archived'

function statusDot(status: string): string {
  if (status === 'active')    return 'bg-cyan-400'
  if (status === 'completed') return 'bg-success'
  return 'bg-text-tertiary'
}

function statusBadgeClass(status: string): string {
  if (status === 'active')    return 'text-cyan-400 bg-cyan-500/10 border border-cyan-500/20'
  if (status === 'completed') return 'text-success bg-emerald-500/10 border border-emerald-500/20'
  return 'text-text-tertiary bg-bg-tertiary border border-border-default'
}

const FILTERS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'completed', label: 'Done' },
  { id: 'archived', label: 'Archived' },
]

/* ── Index Panel ────────────────────────────────────────────── */
export function ProjectsIndexPanel({
  selectedId,
  onSelect,
}: {
  selectedId: string | null
  onSelect: (id: string) => void
}): React.JSX.Element {
  const { projects, filter, loading, setProjects, setLoading, setFilter } = useProjectsStore()

  useEffect(() => {
    async function load() {
      setLoading(true)
      try { setProjects(await window.api.getProjects()) }
      catch (err) { console.error('[ProjectsPage] load error:', err) }
      finally { setLoading(false) }
    }
    load()
  }, [])

  const filtered = filter === 'all' ? projects : projects.filter((p) => p.status === filter)

  return (
    <IndexPanel
      title="Projects"
      count={projects.length}
      onAdd={() => onSelect('__new')}
    >
      {/* Filter pills */}
      <div className="flex gap-1 px-2 pt-2 pb-1 flex-wrap">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={cn(
              'px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors no-drag-region',
              filter === f.id
                ? 'bg-cyan-500/15 text-cyan-400'
                : 'text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary'
            )}
          >
            {f.label}
            <span className="ml-1 opacity-60">
              {f.id === 'all' ? projects.length : projects.filter((p) => p.status === f.id).length}
            </span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-8">
          <Loader className="w-4 h-4 text-cyan-400 animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 gap-2">
          <FolderKanban className="w-8 h-8 text-text-tertiary" />
          <p className="text-xs text-text-tertiary">No {filter !== 'all' ? filter + ' ' : ''}projects</p>
        </div>
      ) : (
        <div className="p-1.5 space-y-0.5">
          {filtered.map((project) => (
            <PanelRow
              key={project.id}
              isActive={selectedId === project.id}
              onClick={() => onSelect(project.id)}
              onDelete={async () => { try { await window.api.deleteProject(project.id); setProjects(projects.filter(p => p.id !== project.id)) } catch {} }}
            >
              <span className={cn('w-2 h-2 rounded-full flex-shrink-0', statusDot(project.status))} />
              <span className="flex-1 text-sm truncate">{project.name}</span>
            </PanelRow>
          ))}
        </div>
      )}
    </IndexPanel>
  )
}

/* ── Content Pane ───────────────────────────────────────────── */
export function ProjectsContent({
  selectedId,
  onCreated,
}: {
  selectedId: string | null
  onCreated: (id: string) => void
}): React.JSX.Element {
  const { projects, addProject, updateProject, removeProject } = useProjectsStore()
  const [newForm, setNewForm] = useState({ name: '', description: '' })
  const [editing, setEditing] = useState(false)
  const [editName, setEditName] = useState('')

  const project = projects.find((p) => p.id === selectedId)

  useEffect(() => {
    setEditing(false)
    setEditName(project?.name ?? '')
  }, [selectedId, project])

  async function handleCreate() {
    if (!newForm.name.trim()) return
    try {
      const id = await window.api.createProject(newForm.name, newForm.description)
      addProject({ id, name: newForm.name, description: newForm.description, status: 'active', created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      setNewForm({ name: '', description: '' })
      onCreated(id)
    } catch (err) { console.error('[ProjectsContent] createProject failed:', err) }
  }

  async function handleSaveName() {
    if (!project || !editName.trim()) { setEditing(false); setEditName(project?.name ?? ''); return }
    try {
      await window.api.updateProject(project.id, { name: editName })
      updateProject(project.id, { name: editName })
      setEditing(false)
    } catch (err) { console.error('[ProjectsContent] saveName failed:', err); setEditName(project.name) }
  }

  async function handleCycleStatus() {
    if (!project) return
    const next: Record<string, Project['status']> = { active: 'completed', completed: 'archived', archived: 'active' }
    const newStatus = next[project.status] ?? 'active'
    try {
      await window.api.updateProject(project.id, { status: newStatus })
      updateProject(project.id, { status: newStatus })
    } catch (err) { console.error('[ProjectsContent] cycleStatus failed:', err) }
  }

  async function handleDelete() {
    if (!project) return
    try {
      await window.api.deleteProject(project.id)
      removeProject(project.id)
    } catch (err) { console.error('[ProjectsContent] deleteProject failed:', err) }
  }

  if (!selectedId) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-center px-8">
        <FolderKanban className="w-10 h-10 text-text-tertiary" />
        <p className="text-sm text-text-secondary font-medium">Select a project</p>
        <p className="text-xs text-text-tertiary">Choose a project from the panel, or click + to create one</p>
      </div>
    )
  }

  if (selectedId === '__new') {
    return (
      <div className="flex flex-col h-full">
        <CommandBar icon={<FolderKanban className="w-4 h-4 text-cyan-400" />} title="New Project" />
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-md space-y-3">
            <input value={newForm.name} onChange={(e) => setNewForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="Project name *" autoFocus onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
              className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors" />
            <input value={newForm.description} onChange={(e) => setNewForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Description (optional)"
              className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors" />
            <button onClick={handleCreate} className="px-4 py-2 rounded-lg bg-accent-cyan text-bg-primary text-sm font-semibold hover:bg-cyan-300 transition-colors no-drag-region">
              Create Project
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!project) return <></>

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <CommandBar
        icon={<FolderKanban className="w-4 h-4 text-cyan-400" />}
        title={project.name}
        actions={
          <>
            <button onClick={() => { setEditing(true); setEditName(project.name) }}
              className="p-1.5 rounded-lg text-text-tertiary hover:text-text-primary hover:bg-bg-tertiary transition-colors no-drag-region">
              <Edit2 className="w-3.5 h-3.5" />
            </button>
            <button onClick={handleDelete}
              className="p-1.5 rounded-lg text-text-tertiary hover:text-danger hover:bg-red-500/10 transition-colors no-drag-region">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </>
        }
      />
      <div className="flex-1 overflow-y-auto p-6 selectable">
        <div className="max-w-md space-y-4">
          {/* Name editor */}
          {editing ? (
            <div className="flex items-center gap-2">
              <input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleSaveName(); if (e.key === 'Escape') { setEditing(false); setEditName(project.name) } }}
                autoFocus
                className="flex-1 bg-bg-tertiary border border-cyan-500/60 rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none"
              />
              <button onClick={handleSaveName} className="p-2 text-success hover:bg-bg-tertiary rounded-lg no-drag-region"><Check className="w-4 h-4" /></button>
              <button onClick={() => { setEditing(false); setEditName(project.name) }} className="p-2 text-text-tertiary hover:bg-bg-tertiary rounded-lg no-drag-region"><X className="w-4 h-4" /></button>
            </div>
          ) : null}

          {/* Status */}
          <div className="bg-bg-secondary border border-border-default rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-text-secondary uppercase tracking-wide">Status</span>
              <button
                onClick={handleCycleStatus}
                className={cn('text-xs font-semibold px-3 py-1.5 rounded-lg capitalize transition-colors no-drag-region', statusBadgeClass(project.status))}
              >
                {project.status}
              </button>
            </div>
            <div className="flex items-center justify-between text-xs text-text-tertiary">
              <span>Created</span>
              <span>{new Date(project.created_at).toLocaleDateString()}</span>
            </div>
          </div>

          {/* Description */}
          {project.description && (
            <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
              <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-2">Description</p>
              <p className="text-sm text-text-secondary">{project.description}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function CommandBar({ icon, title, subtitle, actions }: { icon: React.ReactNode; title: string; subtitle?: string; actions?: React.ReactNode }): React.JSX.Element {
  return (
    <div className="mx-4 mt-4 mb-0 px-4 py-2.5 bg-bg-elevated rounded-xl border border-border-default shadow-lg flex items-center gap-3 flex-shrink-0">
      {icon}
      <span className="text-sm font-semibold text-text-primary">{title}</span>
      {subtitle && (<><span className="text-text-tertiary/50">·</span><span className="text-xs text-text-tertiary">{subtitle}</span></>)}
      {actions && <div className="ml-auto flex items-center gap-1">{actions}</div>}
    </div>
  )
}

export function ProjectsPage(): React.JSX.Element {
  const [selected, setSelected] = useState<string | null>(null)
  return (
    <div className="flex h-full">
      <div className="w-[260px] border-r border-border-default">
        <ProjectsIndexPanel selectedId={selected} onSelect={setSelected} />
      </div>
      <div className="flex-1">
        <ProjectsContent selectedId={selected} onCreated={setSelected} />
      </div>
    </div>
  )
}
