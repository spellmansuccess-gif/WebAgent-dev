import React, { useEffect, useState } from 'react'
import { GraduationCap, Plus, Trash2, Loader } from 'lucide-react'
import { useCoursesStore } from '../../store/courses.store'
import type { Course } from '../../types/global'
import { cn } from '../../lib/utils'
import { IndexPanel, PanelRow } from '../layout/IndexPanel'

const DIFFICULTIES = ['beginner', 'intermediate', 'advanced'] as const
const CATEGORIES = ['Programming', 'Design', 'Business', 'Science', 'Language', 'Math', 'Other']

function difficultyColor(d: string): string {
  if (d === 'beginner') return 'text-success bg-emerald-500/10'
  if (d === 'intermediate') return 'text-warning bg-amber-500/10'
  return 'text-danger bg-red-500/10'
}

function statusColor(s: string): string {
  if (s === 'completed') return 'text-success bg-emerald-500/10'
  if (s === 'in_progress') return 'text-cyan-400 bg-cyan-500/10'
  return 'text-text-tertiary bg-bg-tertiary'
}

/* ── Index Panel ────────────────────────────────────────────── */
export function CoursesIndexPanel({
  selectedId,
  onSelect,
}: {
  selectedId: string | null
  onSelect: (id: string) => void
}): React.JSX.Element {
  const { courses, loading, setCourses, setLoading } = useCoursesStore()

  useEffect(() => {
    async function load() {
      setLoading(true)
      try { setCourses(await window.api.getCourses()) }
      catch (err) { console.error('[CoursesPage] load error:', err) }
      finally { setLoading(false) }
    }
    load()
  }, [])

  return (
    <IndexPanel
      title="Courses"
      count={courses.length}
      onAdd={() => onSelect('__new')}
    >
      {loading ? (
        <div className="flex justify-center py-8">
          <Loader className="w-4 h-4 text-cyan-400 animate-spin" />
        </div>
      ) : courses.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 gap-2">
          <GraduationCap className="w-8 h-8 text-text-tertiary" />
          <p className="text-xs text-text-tertiary">No courses yet</p>
        </div>
      ) : (
        <div className="p-1.5 space-y-0.5">
          {courses.map((course) => (
            <PanelRow
              onDelete={async () => { try { await window.api.deleteCourse(course.id); setCourses(courses.filter(c => c.id !== course.id)) } catch {} }}
              key={course.id}
              isActive={selectedId === course.id}
              onClick={() => onSelect(course.id)}
            >
              <div className="flex-1 min-w-0">
                <p className="text-sm truncate leading-tight">{course.title}</p>
                {/* Mini progress bar */}
                <div className="flex items-center gap-2 mt-1">
                  <div className="flex-1 h-1 bg-bg-tertiary rounded-full overflow-hidden">
                    <div
                      className="h-full bg-cyan-500/60 rounded-full transition-all"
                      style={{ width: `${course.progress}%` }}
                    />
                  </div>
                  <span className="text-[10px] text-text-tertiary flex-shrink-0">{course.progress}%</span>
                </div>
              </div>
            </PanelRow>
          ))}
        </div>
      )}
    </IndexPanel>
  )
}

/* ── Content Pane ───────────────────────────────────────────── */
export function CoursesContent({
  selectedId,
  onCreated,
}: {
  selectedId: string | null
  onCreated: (id: string) => void
}): React.JSX.Element {
  const { courses, addCourse, updateCourse, removeCourse } = useCoursesStore()
  const [newForm, setNewForm] = useState({ title: '', description: '', category: '', difficulty: 'beginner' as Course['difficulty'] })

  const course = courses.find((c) => c.id === selectedId)

  async function handleCreate() {
    if (!newForm.title.trim()) return
    try {
      const id = await window.api.createCourse(newForm)
      addCourse({ id, ...newForm, status: 'not_started', progress: 0, created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      setNewForm({ title: '', description: '', category: '', difficulty: 'beginner' })
      onCreated(id)
    } catch (err) { console.error('[CoursesContent] createCourse failed:', err) }
  }

  async function handleSetProgress(val: number) {
    if (!course) return
    const status: Course['status'] = val === 100 ? 'completed' : val > 0 ? 'in_progress' : 'not_started'
    try {
      await window.api.updateCourse(course.id, { progress: val, status })
      updateCourse(course.id, { progress: val, status })
    } catch (err) { console.error('[CoursesContent] setProgress failed:', err) }
  }

  async function handleDelete() {
    if (!course) return
    try {
      await window.api.deleteCourse(course.id)
      removeCourse(course.id)
    } catch (err) { console.error('[CoursesContent] deleteCourse failed:', err) }
  }

  if (!selectedId) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-center px-8">
        <GraduationCap className="w-10 h-10 text-text-tertiary" />
        <p className="text-sm text-text-secondary font-medium">Select a course</p>
        <p className="text-xs text-text-tertiary">Choose a course from the panel, or click + to add one</p>
      </div>
    )
  }

  if (selectedId === '__new') {
    return (
      <div className="flex flex-col h-full">
        <CommandBar icon={<GraduationCap className="w-4 h-4 text-cyan-400" />} title="Add Course" />
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-md space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <input value={newForm.title} onChange={(e) => setNewForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Course title *" autoFocus
                className="bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors" />
              <select value={newForm.category} onChange={(e) => setNewForm((f) => ({ ...f, category: e.target.value }))}
                className="bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:border-cyan-500/60 transition-colors no-drag-region">
                <option value="">Category</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <textarea value={newForm.description} onChange={(e) => setNewForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="Description (optional)" rows={3}
              className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors resize-none" />
            <div className="flex items-center gap-3">
              <span className="text-xs text-text-secondary">Difficulty:</span>
              <div className="flex gap-2">
                {DIFFICULTIES.map((d) => (
                  <button key={d} onClick={() => setNewForm((f) => ({ ...f, difficulty: d }))}
                    className={cn('px-3 py-1 rounded-lg text-xs font-medium capitalize transition-all border no-drag-region',
                      newForm.difficulty === d ? difficultyColor(d) + ' border-current' : 'border-border-default bg-bg-tertiary text-text-secondary')}>
                    {d}
                  </button>
                ))}
              </div>
            </div>
            <button onClick={handleCreate} className="px-4 py-2 rounded-lg bg-accent-cyan text-bg-primary text-sm font-semibold hover:bg-cyan-300 transition-colors no-drag-region">
              Add Course
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!course) return <></>

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <CommandBar
        icon={<GraduationCap className="w-4 h-4 text-cyan-400" />}
        title={course.title}
        subtitle={course.category || undefined}
        actions={
          <button onClick={handleDelete} className="p-1.5 rounded-lg text-text-tertiary hover:text-danger hover:bg-red-500/10 transition-colors no-drag-region">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        }
      />
      <div className="flex-1 overflow-y-auto p-6 selectable">
        <div className="max-w-md space-y-4">
          {/* Badges */}
          <div className="flex items-center gap-2">
            <span className={cn('text-xs font-semibold px-2.5 py-1 rounded-lg uppercase tracking-wide', difficultyColor(course.difficulty))}>
              {course.difficulty}
            </span>
            <span className={cn('text-xs font-semibold px-2.5 py-1 rounded-lg capitalize', statusColor(course.status))}>
              {course.status.replace('_', ' ')}
            </span>
          </div>

          {/* Description */}
          {course.description && (
            <p className="text-sm text-text-secondary">{course.description}</p>
          )}

          {/* Progress */}
          <div className="bg-bg-secondary border border-border-default rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-text-secondary uppercase tracking-wide">Progress</span>
              <span className="text-lg font-bold text-cyan-400">{course.progress}%</span>
            </div>
            <div className="h-2 bg-bg-tertiary rounded-full overflow-hidden">
              <div
                className="h-full bg-accent-cyan rounded-full transition-all duration-300"
                style={{ width: `${course.progress}%` }}
              />
            </div>
            <input
              type="range" min={0} max={100} step={5}
              value={course.progress}
              onChange={(e) => handleSetProgress(Number(e.target.value))}
              className="w-full accent-cyan-400 no-drag-region"
            />
            <div className="flex justify-between text-[10px] text-text-tertiary">
              <span>0%</span>
              <span>100%</span>
            </div>
          </div>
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

export function CoursesPage(): React.JSX.Element {
  const [selected, setSelected] = useState<string | null>(null)
  return (
    <div className="flex h-full">
      <div className="w-[260px] border-r border-border-default">
        <CoursesIndexPanel selectedId={selected} onSelect={setSelected} />
      </div>
      <div className="flex-1">
        <CoursesContent selectedId={selected} onCreated={setSelected} />
      </div>
    </div>
  )
}
