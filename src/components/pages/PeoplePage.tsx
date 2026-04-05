import React, { useEffect, useState } from 'react'
import { UserCircle, Trash2, Mail, Phone, Loader } from 'lucide-react'
import { usePeopleStore } from '../../store/people.store'
import type { Contact } from '../../types/global'
import { cn } from '../../lib/utils'
import { IndexPanel, PanelRow } from '../layout/IndexPanel'

function getInitials(name: string): string {
  return name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()
}

function getAvatarColor(name: string): string {
  const colors = [
    'bg-cyan-500/15 text-cyan-400',
    'bg-blue-500/15 text-blue-400',
    'bg-purple-500/15 text-purple-400',
    'bg-emerald-500/15 text-emerald-400',
    'bg-amber-500/15 text-amber-400',
    'bg-pink-500/15 text-pink-400',
  ]
  const idx = name.split('').reduce((a, c) => a + c.charCodeAt(0), 0) % colors.length
  return colors[idx]
}

/* ── Index Panel ────────────────────────────────────────────── */
export function PeopleIndexPanel({
  selectedId,
  onSelect,
}: {
  selectedId: string | null
  onSelect: (id: string) => void
}): React.JSX.Element {
  const { contacts, search, loading, setContacts, setLoading, setSearch } = usePeopleStore()

  useEffect(() => {
    async function load() {
      setLoading(true)
      try { setContacts(await window.api.getContacts()) }
      finally { setLoading(false) }
    }
    load()
  }, [])

  const filtered = contacts.filter((c) =>
    !search || c.name.toLowerCase().includes(search.toLowerCase()) ||
    c.email?.toLowerCase().includes(search.toLowerCase()) ||
    c.role?.toLowerCase().includes(search.toLowerCase())
  )

  return (
    <IndexPanel
      title="People"
      count={contacts.length}
      onAdd={() => onSelect('__new')}
      search={search}
      onSearch={setSearch}
      searchPlaceholder="Search contacts…"
    >
      {loading ? (
        <div className="flex justify-center py-8">
          <Loader className="w-4 h-4 text-cyan-400 animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 gap-2">
          <UserCircle className="w-8 h-8 text-text-tertiary" />
          <p className="text-xs text-text-tertiary">{search ? 'No matches' : 'No contacts yet'}</p>
        </div>
      ) : (
        <div className="p-1.5 space-y-0.5">
          {filtered.map((contact) => (
            <PanelRow
              key={contact.id}
              isActive={selectedId === contact.id}
              onClick={() => onSelect(contact.id)}
              onDelete={async () => { try { await window.api.deleteContact(contact.id); setContacts(contacts.filter(c => c.id !== contact.id)) } catch {} }}
            >
              <div className={cn('w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 text-xs font-bold', getAvatarColor(contact.name))}>
                {getInitials(contact.name)}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm truncate leading-tight">{contact.name}</p>
                {contact.role && <p className="text-[10px] text-text-tertiary truncate">{contact.role}</p>}
              </div>
            </PanelRow>
          ))}
        </div>
      )}
    </IndexPanel>
  )
}

/* ── Content Pane ───────────────────────────────────────────── */
export function PeopleContent({
  selectedId,
  onCreated,
}: {
  selectedId: string | null
  onCreated: (id: string) => void
}): React.JSX.Element {
  const { contacts, addContact, removeContact } = usePeopleStore()
  const [newForm, setNewForm] = useState({ name: '', email: '', phone: '', role: '', notes: '' })
  const [editing, setEditing] = useState(false)

  const contact = contacts.find((c) => c.id === selectedId)

  useEffect(() => {
    setEditing(false)
    setNewForm({ name: '', email: '', phone: '', role: '', notes: '' })
  }, [selectedId])

  async function handleCreate() {
    if (!newForm.name.trim()) return
    try {
      const id = await window.api.createContact(newForm)
      addContact({ id, ...newForm, created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      setNewForm({ name: '', email: '', phone: '', role: '', notes: '' })
      onCreated(id)
    } catch (err) { console.error('[PeopleContent] createContact failed:', err) }
  }

  async function handleDelete(id: string) {
    try {
      await window.api.deleteContact(id)
      removeContact(id)
    } catch (err) { console.error('[PeopleContent] deleteContact failed:', err) }
  }

  // Empty state
  if (!selectedId) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-center px-8">
        <UserCircle className="w-10 h-10 text-text-tertiary" />
        <p className="text-sm text-text-secondary font-medium">Select a contact</p>
        <p className="text-xs text-text-tertiary">Choose someone from the panel, or click + to add a contact</p>
      </div>
    )
  }

  // New contact form
  if (selectedId === '__new') {
    return (
      <div className="flex flex-col h-full">
        <CommandBar icon={<UserCircle className="w-4 h-4 text-cyan-400" />} title="New Contact" />
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-md space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <input value={newForm.name} onChange={(e) => setNewForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Full name *" autoFocus
                className="bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors" />
              <input value={newForm.role} onChange={(e) => setNewForm((f) => ({ ...f, role: e.target.value }))}
                placeholder="Role / title"
                className="bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors" />
              <input value={newForm.email} onChange={(e) => setNewForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="Email" type="email"
                className="bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors" />
              <input value={newForm.phone} onChange={(e) => setNewForm((f) => ({ ...f, phone: e.target.value }))}
                placeholder="Phone"
                className="bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors" />
            </div>
            <textarea value={newForm.notes} onChange={(e) => setNewForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="Notes (optional)" rows={3}
              className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors resize-none" />
            <button onClick={handleCreate} className="px-4 py-2 rounded-lg bg-accent-cyan text-bg-primary text-sm font-semibold hover:bg-cyan-300 transition-colors no-drag-region">
              Save Contact
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!contact) return <></>

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <CommandBar
        icon={
          <div className={cn('w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0', getAvatarColor(contact.name))}>
            {getInitials(contact.name)}
          </div>
        }
        title={contact.name}
        subtitle={contact.role}
        actions={
          <button
            onClick={() => handleDelete(contact.id)}
            className="p-1.5 rounded-lg text-text-tertiary hover:text-danger hover:bg-red-500/10 transition-colors no-drag-region"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        }
      />
      <div className="flex-1 overflow-y-auto p-6 selectable">
        <div className="max-w-md space-y-4">
          <div className="bg-bg-secondary border border-border-default rounded-xl overflow-hidden">
            {contact.email && (
              <ContactField icon={<Mail className="w-3.5 h-3.5" />} label="Email" value={contact.email} />
            )}
            {contact.phone && (
              <ContactField icon={<Phone className="w-3.5 h-3.5" />} label="Phone" value={contact.phone} />
            )}
            {contact.notes && (
              <div className="px-4 py-3 border-t border-border-default/50">
                <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium mb-1">Notes</p>
                <p className="text-sm text-text-secondary whitespace-pre-wrap">{contact.notes}</p>
              </div>
            )}
            {!contact.email && !contact.phone && !contact.notes && (
              <div className="px-4 py-6 text-center">
                <p className="text-xs text-text-tertiary">No additional information</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function ContactField({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }): React.JSX.Element {
  return (
    <div className="flex items-center gap-3 px-4 py-3 border-b border-border-default/50 last:border-0">
      <span className="text-text-tertiary flex-shrink-0">{icon}</span>
      <div>
        <p className="text-[10px] text-text-tertiary uppercase tracking-wide font-medium">{label}</p>
        <p className="text-sm text-text-primary">{value}</p>
      </div>
    </div>
  )
}

/* ── Floating Command Bar ───────────────────────────────────── */
function CommandBar({
  icon, title, subtitle, actions,
}: {
  icon: React.ReactNode; title: string; subtitle?: string; actions?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="mx-4 mt-4 mb-0 px-4 py-2.5 bg-bg-elevated rounded-xl border border-border-default shadow-lg flex items-center gap-3 flex-shrink-0">
      {icon}
      <span className="text-sm font-semibold text-text-primary">{title}</span>
      {subtitle && (<><span className="text-text-tertiary/50">·</span><span className="text-xs text-text-tertiary">{subtitle}</span></>)}
      {actions && <div className="ml-auto flex items-center gap-1">{actions}</div>}
    </div>
  )
}

/* ── Legacy export ──────────────────────────────────────────── */
export function PeoplePage(): React.JSX.Element {
  const [selected, setSelected] = useState<string | null>(null)
  return (
    <div className="flex h-full">
      <div className="w-[260px] border-r border-border-default">
        <PeopleIndexPanel selectedId={selected} onSelect={setSelected} />
      </div>
      <div className="flex-1">
        <PeopleContent selectedId={selected} onCreated={setSelected} />
      </div>
    </div>
  )
}
