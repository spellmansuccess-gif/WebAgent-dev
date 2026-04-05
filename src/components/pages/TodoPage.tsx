import React, { useEffect, useState } from 'react'
import { CheckSquare, Plus, Trash2, Calendar, Loader, Check } from 'lucide-react'
import { useTodoStore } from '../../store/todo.store'
import type { TodoTask } from '../../types/global'
import { cn } from '../../lib/utils'
import { IndexPanel } from '../layout/IndexPanel'

function priorityStyle(p: string): string {
  if (p === 'high')   return 'text-danger bg-red-500/10 border border-red-500/20'
  if (p === 'medium') return 'text-warning bg-amber-500/10 border border-amber-500/20'
  return 'text-success bg-emerald-500/10 border border-emerald-500/20'
}

function priorityDot(p: string): string {
  if (p === 'high')   return 'bg-danger'
  if (p === 'medium') return 'bg-warning'
  return 'bg-success'
}

/* ── Index Panel (the full task list) ───────────────────────── */
export function TodoIndexPanel({
  selectedId,
  onSelect,
}: {
  selectedId: string | null
  onSelect: (id: string | null) => void
}): React.JSX.Element {
  const { tasks, filter, loading, setTasks, setFilter, setLoading, addTask, removeTask, toggleTask } = useTodoStore()
  const [quickInput, setQuickInput] = useState('')

  useEffect(() => {
    async function load() {
      setLoading(true)
      try { setTasks(await window.api.getTasks()) }
      catch (err) { console.error('[TodoPage] load error:', err) }
      finally { setLoading(false) }
    }
    load()
  }, [])

  const FILTERS = [
    { id: 'all' as const, label: 'All', count: tasks.length },
    { id: 'active' as const, label: 'Active', count: tasks.filter((t) => !t.completed).length },
    { id: 'completed' as const, label: 'Done', count: tasks.filter((t) => t.completed).length },
  ]

  const filtered = filter === 'all' ? tasks
    : filter === 'active' ? tasks.filter((t) => !t.completed)
    : tasks.filter((t) => t.completed)

  async function handleQuickAdd(e: React.KeyboardEvent) {
    if (e.key !== 'Enter' || !quickInput.trim()) return
    try {
      const newTask = { title: quickInput, description: '', completed: 0, priority: 'medium' as const }
      const id = await window.api.createTask(newTask)
      addTask({ id, ...newTask, created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      setQuickInput('')
      onSelect(id)
    } catch (err) { console.error('[TodoIndexPanel] createTask failed:', err) }
  }

  async function handleToggle(e: React.MouseEvent, id: string) {
    e.stopPropagation()
    try {
      await window.api.toggleTask(id)
      toggleTask(id)
    } catch (err) { console.error('[TodoIndexPanel] toggleTask failed:', err) }
  }

  async function handleDelete(e: React.MouseEvent, id: string) {
    e.stopPropagation()
    try {
      await window.api.deleteTask(id)
      removeTask(id)
      if (selectedId === id) onSelect(null)
    } catch (err) { console.error('[TodoIndexPanel] deleteTask failed:', err) }
  }

  return (
    <IndexPanel
      title="To-do"
      count={tasks.filter((t) => !t.completed).length}
      onAdd={() => onSelect('__new')}
    >
      {/* Quick add */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border-subtle flex-shrink-0">
        <Plus className="w-3.5 h-3.5 text-text-tertiary flex-shrink-0" />
        <input
          value={quickInput}
          onChange={(e) => setQuickInput(e.target.value)}
          onKeyDown={handleQuickAdd}
          placeholder="Quick add — Enter to create…"
          className="flex-1 bg-transparent text-xs text-text-primary placeholder-text-tertiary focus:outline-none"
        />
      </div>

      {/* Filter pills */}
      <div className="flex gap-1 px-2 pt-2 pb-1">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={cn(
              'px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors no-drag-region',
              filter === f.id ? 'bg-cyan-500/15 text-cyan-400' : 'text-text-tertiary hover:text-text-secondary hover:bg-bg-tertiary'
            )}
          >
            {f.label} <span className="opacity-60">{f.count}</span>
          </button>
        ))}
      </div>

      {/* Task list */}
      {loading ? (
        <div className="flex justify-center py-8">
          <Loader className="w-4 h-4 text-cyan-400 animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 gap-2">
          <CheckSquare className="w-7 h-7 text-text-tertiary" />
          <p className="text-xs text-text-tertiary">
            {filter === 'completed' ? 'No completed tasks' : filter === 'active' ? 'All done!' : 'No tasks yet'}
          </p>
        </div>
      ) : (
        <div className="p-1.5 space-y-0.5">
          {filtered.map((task) => (
            <button
              key={task.id}
              onClick={() => onSelect(task.id)}
              className={cn(
                'w-full flex items-start gap-2 px-2.5 py-2 rounded-lg text-left transition-colors no-drag-region group',
                selectedId === task.id
                  ? 'bg-cyan-500/10'
                  : 'hover:bg-bg-tertiary'
              )}
            >
              {/* Checkbox */}
              <button
                onClick={(e) => handleToggle(e, task.id)}
                className={cn(
                  'w-4 h-4 rounded border flex-shrink-0 mt-0.5 flex items-center justify-center transition-all no-drag-region',
                  task.completed ? 'bg-accent-cyan border-accent-cyan' : 'border-text-tertiary hover:border-cyan-400'
                )}
              >
                {task.completed && <Check className="w-2.5 h-2.5 text-bg-primary" />}
              </button>
              <div className="flex-1 min-w-0">
                <p className={cn('text-xs font-medium leading-snug', task.completed ? 'line-through text-text-tertiary' : selectedId === task.id ? 'text-cyan-400' : 'text-text-primary')}>
                  {task.title}
                </p>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className={cn('w-1.5 h-1.5 rounded-full flex-shrink-0', priorityDot(task.priority))} />
                  {task.due_date && (
                    <span className="text-[10px] text-text-tertiary flex items-center gap-0.5">
                      <Calendar className="w-2.5 h-2.5" />
                      {new Date(task.due_date + 'T00:00:00').toLocaleDateString([], { month: 'short', day: 'numeric' })}
                    </span>
                  )}
                </div>
              </div>
              <button
                onClick={(e) => handleDelete(e, task.id)}
                className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-text-tertiary hover:text-danger transition-all flex-shrink-0 no-drag-region"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </button>
          ))}
        </div>
      )}
    </IndexPanel>
  )
}

/* ── Content Pane (task detail) ─────────────────────────────── */
export function TodoContent({
  selectedId,
  onCreated,
}: {
  selectedId: string | null
  onCreated: (id: string) => void
}): React.JSX.Element {
  const { tasks, addTask, toggleTask } = useTodoStore()
  const [newForm, setNewForm] = useState({ title: '', description: '', priority: 'medium' as TodoTask['priority'], due_date: '' })

  const task = tasks.find((t) => t.id === selectedId)

  useEffect(() => {
    setNewForm({ title: '', description: '', priority: 'medium', due_date: '' })
  }, [selectedId])

  async function handleCreate() {
    if (!newForm.title.trim()) return
    try {
      const newTask = { title: newForm.title, description: newForm.description, completed: 0, priority: newForm.priority, due_date: newForm.due_date || undefined }
      const id = await window.api.createTask(newTask)
      addTask({ id, ...newTask, created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      setNewForm({ title: '', description: '', priority: 'medium', due_date: '' })
      onCreated(id)
    } catch (err) { console.error('[TodoContent] createTask failed:', err) }
  }

  async function handleToggle() {
    if (!task) return
    try {
      await window.api.toggleTask(task.id)
      toggleTask(task.id)
    } catch (err) { console.error('[TodoContent] toggleTask failed:', err) }
  }

  if (!selectedId) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-center px-8">
        <CheckSquare className="w-10 h-10 text-text-tertiary" />
        <p className="text-sm text-text-secondary font-medium">Select a task</p>
        <p className="text-xs text-text-tertiary">Choose a task from the panel, or use Quick Add to create one</p>
      </div>
    )
  }

  if (selectedId === '__new') {
    return (
      <div className="flex flex-col h-full">
        <CommandBar icon={<CheckSquare className="w-4 h-4 text-cyan-400" />} title="New Task" />
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-md space-y-3">
            <input value={newForm.title} onChange={(e) => setNewForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="Task title *" autoFocus
              className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors" />
            <textarea value={newForm.description} onChange={(e) => setNewForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Description (optional)" rows={3}
              className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors resize-none" />
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="text-xs text-text-secondary">Priority:</span>
                {(['low', 'medium', 'high'] as const).map((p) => (
                  <button key={p} onClick={() => setNewForm((f) => ({ ...f, priority: p }))}
                    className={cn('px-2.5 py-1 rounded-lg text-xs font-medium capitalize transition-all border no-drag-region',
                      newForm.priority === p ? priorityStyle(p) : 'border-border-default bg-bg-tertiary text-text-secondary')}>
                    {p}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <Calendar className="w-3.5 h-3.5 text-text-tertiary" />
                <input type="date" value={newForm.due_date} onChange={(e) => setNewForm((f) => ({ ...f, due_date: e.target.value }))}
                  className="bg-bg-tertiary border border-border-default rounded-lg px-2 py-1 text-xs text-text-secondary focus:outline-none focus:border-cyan-500/60 transition-colors no-drag-region" />
              </div>
            </div>
            <button onClick={handleCreate} className="px-4 py-2 rounded-lg bg-accent-cyan text-bg-primary text-sm font-semibold hover:bg-cyan-300 transition-colors no-drag-region">
              Add Task
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!task) return <></>

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <CommandBar
        icon={
          <button
            onClick={handleToggle}
            className={cn(
              'w-5 h-5 rounded-md border flex items-center justify-center transition-all no-drag-region flex-shrink-0',
              task.completed ? 'bg-accent-cyan border-accent-cyan' : 'border-text-tertiary hover:border-cyan-400'
            )}
          >
            {task.completed && <Check className="w-3 h-3 text-bg-primary" />}
          </button>
        }
        title={task.title}
        subtitle={task.completed ? 'Completed' : undefined}
      />
      <div className="flex-1 overflow-y-auto p-6 selectable">
        <div className="max-w-md space-y-4">
          {/* Meta row */}
          <div className="flex items-center gap-3">
            <span className={cn('text-xs font-semibold px-2.5 py-1 rounded-lg capitalize', priorityStyle(task.priority))}>
              {task.priority} priority
            </span>
            {task.due_date && (
              <span className="flex items-center gap-1.5 text-xs text-text-secondary">
                <Calendar className="w-3.5 h-3.5 text-text-tertiary" />
                {new Date(task.due_date).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
              </span>
            )}
          </div>

          {/* Description */}
          {task.description && (
            <div className="bg-bg-secondary border border-border-default rounded-xl p-4">
              <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-2">Description</p>
              <p className="text-sm text-text-secondary whitespace-pre-wrap">{task.description}</p>
            </div>
          )}

          {!task.description && (
            <p className="text-xs text-text-tertiary">No description</p>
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
      <span className={cn('text-sm font-semibold text-text-primary flex-1 truncate')}>{title}</span>
      {subtitle && (<span className="text-xs text-text-tertiary flex-shrink-0">{subtitle}</span>)}
      {actions && <div className="ml-auto flex items-center gap-1">{actions}</div>}
    </div>
  )
}

export function TodoPage(): React.JSX.Element {
  const [selected, setSelected] = useState<string | null>(null)
  return (
    <div className="flex h-full">
      <div className="w-[260px] border-r border-border-default">
        <TodoIndexPanel selectedId={selected} onSelect={setSelected} />
      </div>
      <div className="flex-1">
        <TodoContent selectedId={selected} onCreated={setSelected} />
      </div>
    </div>
  )
}
