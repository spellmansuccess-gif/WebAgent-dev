import React, { useEffect, useState } from 'react'
import {
  CalendarDays, Plane, Clock, Users, Cake, Plus, X,
  MapPin, FileText, ChevronDown, ChevronUp, Pencil, Trash2,
  ArrowLeft, ListChecks, StickyNote, Circle
} from 'lucide-react'
import { cn } from '../../lib/utils'
import { useCalendarStore } from '../../store/calendar.store'
import type { CalendarEvent, ItineraryItem } from '../../types/global'

type EventType = 'trip' | 'appointment' | 'meeting' | 'birthday'

const TAB_CONFIG: { id: EventType; label: string; icon: React.ElementType; color: string; accent: string }[] = [
  { id: 'trip',        label: 'Trips',        icon: Plane,  color: 'text-sky-400',    accent: 'bg-sky-400/10 border-sky-400/30' },
  { id: 'appointment', label: 'Appointments', icon: Clock,  color: 'text-amber-400',  accent: 'bg-amber-400/10 border-amber-400/30' },
  { id: 'meeting',     label: 'Meetings',     icon: Users,  color: 'text-violet-400', accent: 'bg-violet-400/10 border-violet-400/30' },
  { id: 'birthday',    label: 'Birthdays',    icon: Cake,   color: 'text-pink-400',   accent: 'bg-pink-400/10 border-pink-400/30' },
]

const EMPTY_FORM = { title: '', date: '', end_date: '', time: '', location: '', notes: '' }
const EMPTY_ITEM_FORM = { day: 1, time: '', activity: '', location: '', notes: '' }

function formatDate(iso: string): string {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  if (!y || !m || !d) return iso
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  return `${months[parseInt(m) - 1]} ${parseInt(d)}, ${y}`
}

function formatTime(t: string): string {
  if (!t) return ''
  const [h, min] = t.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 || 12
  return `${h12}:${String(min).padStart(2, '0')} ${ampm}`
}

function daysUntilBirthday(dateStr: string): number {
  if (!dateStr) return 0
  const today = new Date()
  const parts = dateStr.split('-')
  const month = parseInt(parts[1]) - 1
  const day = parseInt(parts[2])
  let next = new Date(today.getFullYear(), month, day)
  if (next < today) next = new Date(today.getFullYear() + 1, month, day)
  return Math.ceil((next.getTime() - today.setHours(0,0,0,0)) / 86400000)
}

/** Given a trip's start date and a 1-based day number, return the calendar date string */
function dayDate(startDate: string, dayNum: number): string {
  if (!startDate) return ''
  const d = new Date(startDate + 'T00:00:00')
  d.setDate(d.getDate() + dayNum - 1)
  return d.toISOString().slice(0, 10)
}

function tripDayCount(start: string, end: string): number {
  if (!start || !end) return 0
  const diff = new Date(end + 'T00:00:00').getTime() - new Date(start + 'T00:00:00').getTime()
  return Math.max(1, Math.round(diff / 86400000) + 1)
}

// ─── Trip Itinerary View ────────────────────────────────────────────────────

interface ItineraryViewProps {
  trip: CalendarEvent
  items: ItineraryItem[]
  onBack: () => void
  onAddItem: (item: Omit<ItineraryItem, 'id' | 'created_at'>) => Promise<void>
  onDeleteItem: (id: string) => Promise<void>
  onEditItem: (id: string, updates: Partial<ItineraryItem>) => Promise<void>
}

function ItineraryView({ trip, items, onBack, onAddItem, onDeleteItem, onEditItem }: ItineraryViewProps) {
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(EMPTY_ITEM_FORM)
  const [editingId, setEditingId] = useState<string | null>(null)

  const totalDays = tripDayCount(trip.date || '', trip.end_date || '')
  // Collect all day numbers that have items, plus ensure days 1..totalDays are shown
  const dayNums = Array.from(
    new Set([
      ...Array.from({ length: totalDays }, (_, i) => i + 1),
      ...items.map((i) => i.day)
    ])
  ).sort((a, b) => a - b)

  function openAdd(day?: number) {
    setEditingId(null)
    setForm({ ...EMPTY_ITEM_FORM, day: day ?? 1 })
    setShowForm(true)
  }

  function openEdit(item: ItineraryItem) {
    setEditingId(item.id)
    setForm({ day: item.day, time: item.time || '', activity: item.activity, location: item.location || '', notes: item.notes || '' })
    setShowForm(true)
  }

  async function handleSave() {
    if (!form.activity.trim()) return
    if (editingId) {
      await onEditItem(editingId, { ...form })
    } else {
      await onAddItem({ trip_id: trip.id, ...form })
    }
    setForm(EMPTY_ITEM_FORM)
    setEditingId(null)
    setShowForm(false)
  }

  return (
    <div className="h-full flex flex-col bg-bg-primary">
      {/* Header */}
      <div className="flex items-center gap-3 px-6 py-4 border-b border-border-default flex-shrink-0">
        <button
          onClick={onBack}
          className="p-1.5 rounded-md hover:bg-bg-tertiary text-text-tertiary hover:text-text-primary transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <Plane className="w-4 h-4 text-sky-400 flex-shrink-0" />
          <span className="text-base font-semibold text-text-primary truncate">{trip.title}</span>
          {trip.location && (
            <span className="flex items-center gap-1 text-xs text-text-tertiary">
              <MapPin className="w-3 h-3" /> {trip.location}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {trip.date && (
            <span className="text-xs text-text-tertiary">
              {trip.end_date ? `${formatDate(trip.date)} – ${formatDate(trip.end_date)}` : formatDate(trip.date)}
            </span>
          )}
          <button
            onClick={() => openAdd()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-400/10 hover:bg-sky-400/20 text-sky-400 text-sm font-medium transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Activity
          </button>
        </div>
      </div>

      {/* Add / edit form */}
      {showForm && (
        <div className="px-6 py-4 border-b border-border-default bg-bg-secondary flex-shrink-0">
          <div className="flex items-center justify-between mb-3">
            <span className="text-sm font-medium text-text-primary">
              {editingId ? 'Edit Activity' : 'New Activity'}
            </span>
            <button onClick={() => { setShowForm(false); setEditingId(null) }}>
              <X className="w-4 h-4 text-text-tertiary" />
            </button>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="flex flex-col gap-1">
              <label className="text-xxs text-text-tertiary uppercase tracking-wide">Day</label>
              <input
                type="number"
                min={1}
                className="px-3 py-1.5 rounded-md bg-bg-tertiary border border-border-default text-sm text-text-primary focus:outline-none focus:border-sky-400"
                value={form.day}
                onChange={(e) => setForm((f) => ({ ...f, day: Math.max(1, parseInt(e.target.value) || 1) }))}
              />
            </div>
            <div className="flex flex-col gap-1">
              <label className="text-xxs text-text-tertiary uppercase tracking-wide">Time (optional)</label>
              <input
                type="time"
                className="px-3 py-1.5 rounded-md bg-bg-tertiary border border-border-default text-sm text-text-primary focus:outline-none focus:border-sky-400"
                value={form.time}
                onChange={(e) => setForm((f) => ({ ...f, time: e.target.value }))}
              />
            </div>
            <input
              className="px-3 py-1.5 rounded-md bg-bg-tertiary border border-border-default text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-sky-400"
              placeholder="Location (optional)"
              value={form.location}
              onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
              style={{ alignSelf: 'flex-end' }}
            />
            <input
              className="col-span-3 px-3 py-1.5 rounded-md bg-bg-tertiary border border-border-default text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-sky-400"
              placeholder="Activity description *"
              value={form.activity}
              onChange={(e) => setForm((f) => ({ ...f, activity: e.target.value }))}
            />
            <textarea
              className="col-span-3 px-3 py-1.5 rounded-md bg-bg-tertiary border border-border-default text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-sky-400 resize-none"
              placeholder="Notes (optional)"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </div>
          <div className="flex gap-2 mt-3">
            <button
              onClick={handleSave}
              disabled={!form.activity.trim()}
              className="px-4 py-1.5 rounded-md bg-sky-400 text-bg-primary text-sm font-medium disabled:opacity-40 hover:bg-sky-300 transition-colors"
            >
              {editingId ? 'Save Changes' : 'Add'}
            </button>
            <button
              onClick={() => { setShowForm(false); setEditingId(null) }}
              className="px-4 py-1.5 rounded-md bg-bg-tertiary text-text-secondary text-sm hover:bg-border-default transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Itinerary content */}
      <div className="flex-1 overflow-y-auto p-6">
        {items.length === 0 && !showForm && (
          <div className="flex flex-col items-center justify-center h-48 text-center">
            <ListChecks className="w-10 h-10 mb-3 text-sky-400 opacity-20" />
            <p className="text-sm text-text-tertiary">No itinerary yet</p>
            <button
              onClick={() => openAdd(1)}
              className="mt-3 text-xs text-sky-400 hover:underline"
            >
              Add your first activity
            </button>
          </div>
        )}

        {dayNums.map((dayNum) => {
          const dayItems = items
            .filter((i) => i.day === dayNum)
            .sort((a, b) => (a.time || '').localeCompare(b.time || ''))
          const date = dayDate(trip.date || '', dayNum)

          return (
            <div key={dayNum} className="mb-6">
              {/* Day header */}
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <div className="flex items-center justify-center w-7 h-7 rounded-full bg-sky-400/20 text-sky-400 text-xs font-bold">
                    {dayNum}
                  </div>
                  <div>
                    <span className="text-sm font-semibold text-text-primary">Day {dayNum}</span>
                    {date && (
                      <span className="ml-2 text-xs text-text-tertiary">{formatDate(date)}</span>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => openAdd(dayNum)}
                  className="flex items-center gap-1 text-xxs text-sky-400 hover:text-sky-300 transition-colors"
                >
                  <Plus className="w-3 h-3" />
                  Add
                </button>
              </div>

              {/* Day divider */}
              <div className="ml-3.5 border-l-2 border-sky-400/20 pl-5 space-y-2">
                {dayItems.length === 0 && (
                  <p className="text-xs text-text-tertiary italic py-1">No activities planned</p>
                )}
                {dayItems.map((item) => (
                  <div
                    key={item.id}
                    className="group relative rounded-lg border border-sky-400/20 bg-sky-400/5 hover:border-sky-400/40 transition-all p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 flex-1 min-w-0">
                        <Circle className="w-2 h-2 text-sky-400 flex-shrink-0 mt-1.5" fill="currentColor" />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            {item.time && (
                              <span className="text-xs font-medium text-sky-400">{formatTime(item.time)}</span>
                            )}
                            <span className="text-sm text-text-primary">{item.activity}</span>
                          </div>
                          {item.location && (
                            <span className="flex items-center gap-1 text-xs text-text-tertiary mt-0.5">
                              <MapPin className="w-3 h-3" />{item.location}
                            </span>
                          )}
                          {item.notes && (
                            <p className="flex items-start gap-1 text-xs text-text-tertiary mt-1">
                              <StickyNote className="w-3 h-3 flex-shrink-0 mt-0.5" />{item.notes}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0">
                        <button
                          onClick={() => openEdit(item)}
                          className="p-1 rounded hover:bg-bg-tertiary text-text-tertiary hover:text-text-secondary"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => onDeleteItem(item.id)}
                          className="p-1 rounded hover:bg-red-500/10 text-text-tertiary hover:text-red-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ─── Main Calendar Page ─────────────────────────────────────────────────────

export function CalendarPage(): React.JSX.Element {
  const {
    events, loading, setEvents, setLoading, addEvent, updateEvent, removeEvent,
    itinerary, setItinerary, addItineraryItem, updateItineraryItem: storeUpdateItem, removeItineraryItem
  } = useCalendarStore()
  const [activeTab, setActiveTab] = useState<EventType>('trip')
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      setLoading(true)
      try { setEvents((await window.api.getCalendarEvents()) as CalendarEvent[]) }
      catch (err) { console.error('[CalendarPage] load error:', err) }
      finally { setLoading(false) }
    }
    load()
  }, [])

  const tab = TAB_CONFIG.find((t) => t.id === activeTab)!
  const filtered = events
    .filter((e) => e.type === activeTab)
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''))

  // If a trip is selected, show itinerary view
  const selectedTrip = selectedTripId ? events.find((e) => e.id === selectedTripId) ?? null : null

  async function openItinerary(trip: CalendarEvent) {
    setSelectedTripId(trip.id)
    if (!itinerary[trip.id]) {
      try {
        const items = (await window.api.getTripItinerary(trip.id)) as ItineraryItem[]
        setItinerary(trip.id, items)
      } catch (err) { console.error('[CalendarPage] getTripItinerary failed:', err) }
    }
  }

  async function handleAddItineraryItem(item: Omit<ItineraryItem, 'id' | 'created_at'>) {
    try {
      const id = (await window.api.createItineraryItem(item)) as string
      addItineraryItem({ ...item, id, created_at: new Date().toISOString() })
    } catch (err) { console.error('[CalendarPage] createItineraryItem failed:', err) }
  }

  async function handleDeleteItineraryItem(id: string) {
    try {
      await window.api.deleteItineraryItem(id)
      if (selectedTripId) removeItineraryItem(id, selectedTripId)
    } catch (err) { console.error('[CalendarPage] deleteItineraryItem failed:', err) }
  }

  async function handleEditItineraryItem(id: string, updates: Partial<ItineraryItem>) {
    try {
      await window.api.updateItineraryItem(id, updates)
      storeUpdateItem(id, updates)
    } catch (err) { console.error('[CalendarPage] updateItineraryItem failed:', err) }
  }

  function openAddForm() {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setShowForm(true)
  }

  function openEditForm(e: CalendarEvent) {
    setEditingId(e.id)
    setForm({
      title: e.title,
      date: e.date || '',
      end_date: e.end_date || '',
      time: e.time || '',
      location: e.location || '',
      notes: e.notes || '',
    })
    setShowForm(true)
  }

  async function handleSave() {
    if (!form.title.trim()) return
    try {
      if (editingId) {
        await window.api.updateCalendarEvent(editingId, { ...form, type: activeTab })
        updateEvent(editingId, { ...form, type: activeTab })
      } else {
        const id = await window.api.createCalendarEvent({ ...form, type: activeTab })
        addEvent({
          id: id as string,
          type: activeTab,
          title: form.title,
          date: form.date,
          end_date: form.end_date,
          time: form.time,
          location: form.location,
          notes: form.notes,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
      }
      setForm(EMPTY_FORM)
      setEditingId(null)
      setShowForm(false)
    } catch (err) { console.error('[CalendarPage] handleSave failed:', err) }
  }

  async function handleDelete(id: string) {
    try {
      await window.api.deleteCalendarEvent(id)
      removeEvent(id)
      if (selectedTripId === id) setSelectedTripId(null)
    } catch (err) { console.error('[CalendarPage] deleteCalendarEvent failed:', err) }
  }

  // Show itinerary drill-down when a trip is selected
  if (selectedTrip) {
    return (
      <ItineraryView
        trip={selectedTrip}
        items={itinerary[selectedTrip.id] ?? []}
        onBack={() => setSelectedTripId(null)}
        onAddItem={handleAddItineraryItem}
        onDeleteItem={handleDeleteItineraryItem}
        onEditItem={handleEditItineraryItem}
      />
    )
  }

  return (
    <div className="h-full flex flex-col bg-bg-primary">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border-default flex-shrink-0">
        <div className="flex items-center gap-2">
          <CalendarDays className="w-5 h-5 text-accent-cyan" />
          <h1 className="text-base font-semibold text-text-primary">Calendar</h1>
        </div>
        <button
          onClick={openAddForm}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-accent-cyan/10 hover:bg-accent-cyan/20 text-accent-cyan text-sm font-medium transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          Add {tab.label.replace(/s$/, '')}
        </button>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-border-default flex-shrink-0">
        {TAB_CONFIG.map((t) => {
          const Icon = t.icon
          const isActive = activeTab === t.id
          return (
            <button
              key={t.id}
              onClick={() => { setActiveTab(t.id); setShowForm(false); setSelectedTripId(null) }}
              className={cn(
                'flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium transition-colors border-b-2 -mb-px',
                isActive
                  ? `${t.color} border-current`
                  : 'text-text-tertiary hover:text-text-secondary border-transparent'
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
              {events.filter((e) => e.type === t.id).length > 0 && (
                <span className={cn('text-xxs px-1.5 py-0.5 rounded-full', isActive ? t.accent : 'bg-bg-tertiary text-text-tertiary')}>
                  {events.filter((e) => e.type === t.id).length}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* Add / Edit form */}
      {showForm && (
        <div className="px-6 py-4 border-b border-border-default bg-bg-secondary flex-shrink-0">
          <div className="flex items-center justify-between mb-3">
            <span className="text-sm font-medium text-text-primary">
              {editingId ? `Edit ${tab.label.replace(/s$/, '')}` : `New ${tab.label.replace(/s$/, '')}`}
            </span>
            <button onClick={() => { setShowForm(false); setEditingId(null) }}>
              <X className="w-4 h-4 text-text-tertiary hover:text-text-secondary" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <input
              className="col-span-2 px-3 py-1.5 rounded-md bg-bg-tertiary border border-border-default text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-accent-cyan"
              placeholder={activeTab === 'birthday' ? 'Name' : 'Title'}
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
            />
            <div className="flex flex-col gap-1">
              <label className="text-xxs text-text-tertiary uppercase tracking-wide">
                {activeTab === 'trip' ? 'Start Date' : activeTab === 'birthday' ? 'Birthday Date' : 'Date'}
              </label>
              <input
                type="date"
                className="px-3 py-1.5 rounded-md bg-bg-tertiary border border-border-default text-sm text-text-primary focus:outline-none focus:border-accent-cyan"
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
              />
            </div>
            {activeTab === 'trip' ? (
              <div className="flex flex-col gap-1">
                <label className="text-xxs text-text-tertiary uppercase tracking-wide">End Date</label>
                <input
                  type="date"
                  className="px-3 py-1.5 rounded-md bg-bg-tertiary border border-border-default text-sm text-text-primary focus:outline-none focus:border-accent-cyan"
                  value={form.end_date}
                  onChange={(e) => setForm((f) => ({ ...f, end_date: e.target.value }))}
                />
              </div>
            ) : activeTab !== 'birthday' ? (
              <div className="flex flex-col gap-1">
                <label className="text-xxs text-text-tertiary uppercase tracking-wide">Time</label>
                <input
                  type="time"
                  className="px-3 py-1.5 rounded-md bg-bg-tertiary border border-border-default text-sm text-text-primary focus:outline-none focus:border-accent-cyan"
                  value={form.time}
                  onChange={(e) => setForm((f) => ({ ...f, time: e.target.value }))}
                />
              </div>
            ) : <div />}
            <input
              className="col-span-2 px-3 py-1.5 rounded-md bg-bg-tertiary border border-border-default text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-accent-cyan"
              placeholder={activeTab === 'trip' ? 'Destination' : activeTab === 'meeting' ? 'Location or meeting link' : 'Location (optional)'}
              value={form.location}
              onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
            />
            <textarea
              className="col-span-2 px-3 py-1.5 rounded-md bg-bg-tertiary border border-border-default text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-accent-cyan resize-none"
              placeholder="Notes (optional)"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </div>
          <div className="flex gap-2 mt-3">
            <button
              onClick={handleSave}
              disabled={!form.title.trim()}
              className="px-4 py-1.5 rounded-md bg-accent-cyan text-bg-primary text-sm font-medium disabled:opacity-40 hover:bg-accent-cyan/90 transition-colors"
            >
              {editingId ? 'Save Changes' : 'Add'}
            </button>
            <button
              onClick={() => { setShowForm(false); setEditingId(null) }}
              className="px-4 py-1.5 rounded-md bg-bg-tertiary text-text-secondary text-sm hover:bg-border-default transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6">
        {loading && (
          <div className="flex items-center justify-center h-32">
            <div className="w-5 h-5 border-2 border-accent-cyan border-t-transparent rounded-full animate-spin" />
          </div>
        )}
        {!loading && filtered.length === 0 && (
          <div className="flex flex-col items-center justify-center h-48 text-center">
            <tab.icon className={cn('w-10 h-10 mb-3 opacity-20', tab.color)} />
            <p className="text-sm text-text-tertiary">No {tab.label.toLowerCase()} yet</p>
            <button onClick={openAddForm} className="mt-3 text-xs text-accent-cyan hover:underline">
              Add your first {tab.label.toLowerCase().replace(/s$/, '')}
            </button>
          </div>
        )}
        {!loading && filtered.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {filtered.map((event) => {
              const isExpanded = expandedId === event.id
              const daysTil = activeTab === 'birthday' ? daysUntilBirthday(event.date) : null
              return (
                <div key={event.id} className={cn('rounded-lg border bg-bg-secondary transition-all', tab.accent)}>
                  <div className="p-4">
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <span className="text-sm font-medium text-text-primary leading-snug">{event.title}</span>
                      <div className="flex gap-1 flex-shrink-0">
                        <button
                          onClick={() => openEditForm(event)}
                          className="p-1 rounded hover:bg-bg-tertiary text-text-tertiary hover:text-text-secondary transition-colors"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => handleDelete(event.id)}
                          className="p-1 rounded hover:bg-red-500/10 text-text-tertiary hover:text-red-400 transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      {event.date && (
                        <span className="flex items-center gap-1 text-xs text-text-secondary">
                          <CalendarDays className="w-3 h-3" />
                          {activeTab === 'trip' && event.end_date
                            ? `${formatDate(event.date)} – ${formatDate(event.end_date)}`
                            : formatDate(event.date)}
                        </span>
                      )}
                      {event.time && activeTab !== 'birthday' && (
                        <span className="flex items-center gap-1 text-xs text-text-secondary">
                          <Clock className="w-3 h-3" />
                          {formatTime(event.time)}
                        </span>
                      )}
                      {event.location && (
                        <span className="flex items-center gap-1 text-xs text-text-secondary">
                          <MapPin className="w-3 h-3" />
                          {event.location}
                        </span>
                      )}
                      {activeTab === 'birthday' && daysTil !== null && (
                        <span className={cn('text-xs font-medium', daysTil === 0 ? 'text-pink-400' : daysTil <= 7 ? 'text-amber-400' : 'text-text-tertiary')}>
                          {daysTil === 0 ? '🎂 Today!' : `${daysTil}d away`}
                        </span>
                      )}
                    </div>

                    {/* Itinerary button (trips only) */}
                    {activeTab === 'trip' && (
                      <button
                        onClick={() => openItinerary(event)}
                        className="flex items-center gap-1.5 mt-3 text-xs text-sky-400 hover:text-sky-300 transition-colors"
                      >
                        <ListChecks className="w-3.5 h-3.5" />
                        View Itinerary
                      </button>
                    )}

                    {event.notes && (
                      <button
                        onClick={() => setExpandedId(isExpanded ? null : event.id)}
                        className="flex items-center gap-1 mt-2 text-xxs text-text-tertiary hover:text-text-secondary transition-colors"
                      >
                        <FileText className="w-3 h-3" />
                        Notes
                        {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                    )}
                    {isExpanded && event.notes && (
                      <p className="mt-2 text-xs text-text-secondary leading-relaxed border-t border-border-default pt-2">
                        {event.notes}
                      </p>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
