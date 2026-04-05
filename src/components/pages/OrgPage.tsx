import React, { useEffect, useState, useCallback } from 'react'
import {
  Plus, Trash2, Users, UserCircle, Search, ArrowRight,
  Network, ChevronRight, Mail, Phone, FileText, X
} from 'lucide-react'
import type { Team, TeamMember, Contact } from '../../types/global'
import { cn } from '../../lib/utils'
import { MemberPickerModal } from '../common/MemberPickerModal'

type OrgTab = 'teams' | 'people'

interface OrgPageProps {
  initialTab?: OrgTab
}

// ── Helpers ───────────────────────────────────────────────────

function getInitials(name: string): string {
  return name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()
}

const AVATAR_COLORS = [
  'bg-cyan-500/20 text-cyan-400',
  'bg-purple-500/20 text-purple-400',
  'bg-emerald-500/20 text-emerald-400',
  'bg-amber-500/20 text-amber-400',
  'bg-blue-500/20 text-blue-400',
  'bg-rose-500/20 text-rose-400',
]

function avatarColor(name: string): string {
  let h = 0
  for (let i = 0; i < name.length; i++) h += name.charCodeAt(i)
  return AVATAR_COLORS[h % AVATAR_COLORS.length]
}

// ── Team Detail Pane ─────────────────────────────────────────

interface TeamDetailProps {
  team: Team
  onDelete: (id: string) => void
  onNavigateToContact: (contactId: string) => void
}

function TeamDetail({ team, onDelete, onNavigateToContact }: TeamDetailProps): React.JSX.Element {
  const [members, setMembers] = useState<TeamMember[]>([])
  const [showPicker, setShowPicker] = useState(false)

  const loadMembers = useCallback(() => {
    window.api.getTeamMembers(team.id).then(setMembers).catch((err) => {
      console.error('[OrgPage] getTeamMembers failed:', err)
    })
  }, [team.id])

  useEffect(() => { loadMembers() }, [loadMembers])

  async function handleAddContacts(contacts: Contact[]) {
    try {
      for (const contact of contacts) {
        await window.api.addTeamMember(team.id, {
          name: contact.name,
          role: contact.role ?? '',
          email: contact.email ?? '',
          status: 'active',
          contact_id: contact.id,
        })
      }
      loadMembers()
      setShowPicker(false)
    } catch (err) {
      console.error('[OrgPage] addTeamMember failed:', err)
    }
  }

  async function handleRemoveMember(memberId: string) {
    try {
      await window.api.removeTeamMember(memberId)
      loadMembers()
    } catch (err) {
      console.error('[OrgPage] removeTeamMember failed:', err)
    }
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Command bar */}
      <div className="flex-shrink-0 px-5 py-3 glass border-b border-white/5 flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <h2 className="text-sm font-semibold text-text-primary truncate">{team.name}</h2>
          <p className="text-[10px] text-text-tertiary">{members.length} member{members.length !== 1 ? 's' : ''}</p>
        </div>
        <button
          onClick={() => setShowPicker(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-elevated text-xs text-cyan-400 border-cyan-500/20 hover:border-cyan-500/40 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" /> Add people
        </button>
        <button
          onClick={() => onDelete(team.id)}
          className="w-7 h-7 rounded-lg flex items-center justify-center text-text-tertiary hover:text-danger hover:bg-red-500/10 transition-colors"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Members list */}
      <div className="flex-1 overflow-y-auto p-5 space-y-2">
        {members.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full gap-3 text-center">
            <Users className="w-8 h-8 text-text-tertiary" />
            <p className="text-sm text-text-tertiary">No members yet</p>
            <button
              onClick={() => setShowPicker(true)}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 text-xs font-medium hover:bg-cyan-500/20 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> Add people from contacts
            </button>
          </div>
        ) : (
          members.map((member) => (
            <div
              key={member.id}
              className="glass rounded-xl px-4 py-3 flex items-center gap-3 group"
            >
              <div className={cn('w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold flex-shrink-0', avatarColor(member.name))}>
                {getInitials(member.name)}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-text-primary truncate">{member.name}</p>
                {member.role && (
                  <p className="text-[11px] text-text-tertiary truncate">{member.role}</p>
                )}
              </div>
              <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                {member.contact_id && (
                  <button
                    onClick={() => onNavigateToContact(member.contact_id!)}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] text-cyan-400 hover:bg-cyan-500/10 transition-colors"
                    title="Go to contact"
                  >
                    <ArrowRight className="w-3 h-3" /> contact
                  </button>
                )}
                <button
                  onClick={() => handleRemoveMember(member.id)}
                  className="w-6 h-6 rounded-lg flex items-center justify-center text-text-tertiary hover:text-danger hover:bg-red-500/10 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {showPicker && (
        <MemberPickerModal
          mode="add-to-team"
          teamId={team.id}
          teamName={team.name}
          onConfirm={handleAddContacts}
          onClose={() => setShowPicker(false)}
        />
      )}
    </div>
  )
}

// ── Person Detail Pane ────────────────────────────────────────

interface PersonDetailProps {
  contact: Contact
  onDelete: (id: string) => void
  onNavigateToTeam: (teamId: string) => void
}

function PersonDetail({ contact, onDelete, onNavigateToTeam }: PersonDetailProps): React.JSX.Element {
  const [contactTeams, setContactTeams] = useState<Team[]>([])
  const [allTeams, setAllTeams] = useState<Team[]>([])
  const [showPicker, setShowPicker] = useState(false)

  const loadTeams = useCallback(() => {
    window.api.getContactTeams(contact.id).then(setContactTeams).catch((err) => {
      console.error('[OrgPage] getContactTeams failed:', err)
    })
  }, [contact.id])

  useEffect(() => { loadTeams() }, [loadTeams])
  useEffect(() => {
    window.api.getTeams().then(setAllTeams).catch((err) => {
      console.error('[OrgPage] getTeams failed:', err)
    })
  }, [])

  async function handleAddToTeams(teams: Team[]) {
    try {
      for (const team of teams) {
        await window.api.addTeamMember(team.id, {
          name: contact.name,
          role: contact.role ?? '',
          email: contact.email ?? '',
          status: 'active',
          contact_id: contact.id,
        })
      }
      loadTeams()
      setShowPicker(false)
    } catch (err) {
      console.error('[OrgPage] addTeamMember failed:', err)
    }
  }

  async function handleRemoveFromTeam(team: Team) {
    try {
      const members = await window.api.getTeamMembers(team.id)
      const row = members.find((m) => m.contact_id === contact.id)
      if (row) {
        await window.api.removeTeamMember(row.id)
        loadTeams()
      }
    } catch (err) {
      console.error('[OrgPage] handleRemoveFromTeam failed:', err)
    }
  }

  // Suppress unused warning — allTeams is passed to MemberPickerModal via context
  void allTeams

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Command bar */}
      <div className="flex-shrink-0 px-5 py-3 glass border-b border-white/5 flex items-center gap-3">
        <div className={cn('w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0', avatarColor(contact.name))}>
          {getInitials(contact.name)}
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-sm font-semibold text-text-primary truncate">{contact.name}</h2>
          {contact.role && <p className="text-[10px] text-text-tertiary truncate">{contact.role}</p>}
        </div>
        <button
          onClick={() => setShowPicker(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-elevated text-xs text-cyan-400 border-cyan-500/20 hover:border-cyan-500/40 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" /> Add to team
        </button>
        <button
          onClick={() => onDelete(contact.id)}
          className="w-7 h-7 rounded-lg flex items-center justify-center text-text-tertiary hover:text-danger hover:bg-red-500/10 transition-colors"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {/* Detail body */}
      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {/* Contact info card */}
        <div className="glass rounded-xl p-4 space-y-2">
          <p className="text-[10px] font-semibold text-text-tertiary uppercase tracking-wide mb-3">Contact Info</p>
          {contact.email && (
            <div className="flex items-center gap-2.5 text-xs text-text-secondary">
              <Mail className="w-3.5 h-3.5 text-text-tertiary flex-shrink-0" />
              {contact.email}
            </div>
          )}
          {contact.phone && (
            <div className="flex items-center gap-2.5 text-xs text-text-secondary">
              <Phone className="w-3.5 h-3.5 text-text-tertiary flex-shrink-0" />
              {contact.phone}
            </div>
          )}
          {contact.notes && (
            <div className="flex items-start gap-2.5 text-xs text-text-secondary">
              <FileText className="w-3.5 h-3.5 text-text-tertiary flex-shrink-0 mt-0.5" />
              <span className="whitespace-pre-wrap">{contact.notes}</span>
            </div>
          )}
          {!contact.email && !contact.phone && !contact.notes && (
            <p className="text-xs text-text-tertiary">No contact details</p>
          )}
        </div>

        {/* Teams section */}
        <div>
          <p className="text-[10px] font-semibold text-text-tertiary uppercase tracking-wide mb-2">Teams</p>
          {contactTeams.length === 0 ? (
            <div className="glass rounded-xl px-4 py-3 text-xs text-text-tertiary">
              Not a member of any team
            </div>
          ) : (
            <div className="space-y-2">
              {contactTeams.map((team) => (
                <div key={team.id} className="glass rounded-xl px-4 py-3 flex items-center gap-3 group">
                  <div className="w-7 h-7 rounded-lg bg-blue-500/10 flex items-center justify-center flex-shrink-0">
                    <Users className="w-3.5 h-3.5 text-blue-400" />
                  </div>
                  <span className="flex-1 text-sm font-medium text-text-primary truncate">{team.name}</span>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={() => onNavigateToTeam(team.id)}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] text-cyan-400 hover:bg-cyan-500/10 transition-colors"
                    >
                      <ArrowRight className="w-3 h-3" /> team
                    </button>
                    <button
                      onClick={() => handleRemoveFromTeam(team)}
                      className="w-6 h-6 rounded-lg flex items-center justify-center text-text-tertiary hover:text-danger hover:bg-red-500/10 transition-colors"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {showPicker && (
        <MemberPickerModal
          mode="add-to-contact"
          contactId={contact.id}
          contactName={contact.name}
          onConfirm={handleAddToTeams}
          onClose={() => setShowPicker(false)}
        />
      )}
    </div>
  )
}

// ── Main OrgPage ──────────────────────────────────────────────

export function OrgPage({ initialTab = 'teams' }: OrgPageProps): React.JSX.Element {
  const [tab, setTab] = useState<OrgTab>(initialTab)
  const [teams, setTeams] = useState<Team[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null)
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [memberCounts, setMemberCounts] = useState<Record<string, number>>({})

  // New item form state
  const [showNewTeam, setShowNewTeam] = useState(false)
  const [newTeamName, setNewTeamName] = useState('')
  const [showNewContact, setShowNewContact] = useState(false)
  const [newContactName, setNewContactName] = useState('')
  const [newContactRole, setNewContactRole] = useState('')

  const loadTeams = useCallback(async () => {
    try {
      const ts = await window.api.getTeams()
      setTeams(ts)
      // Use allSettled so a single failing member-count request doesn't prevent
      // the rest of the counts from being displayed.
      const results = await Promise.allSettled(
        ts.map((t) => window.api.getTeamMembers(t.id).then((m) => ({ id: t.id, count: m.length })))
      )
      const counts: Record<string, number> = {}
      for (const r of results) {
        if (r.status === 'fulfilled') counts[r.value.id] = r.value.count
      }
      setMemberCounts(counts)
    } catch (err) {
      console.error('[OrgPage] loadTeams failed:', err)
    }
  }, [])

  const loadContacts = useCallback(() => {
    window.api.getContacts().then(setContacts).catch((err) => {
      console.error('[OrgPage] getContacts failed:', err)
    })
  }, [])

  useEffect(() => { loadTeams() }, [loadTeams])
  useEffect(() => { loadContacts() }, [loadContacts])

  // Auto-select first item only when the list first populates (no selection yet)
  useEffect(() => {
    if (tab === 'teams' && teams.length > 0 && !selectedTeamId) {
      setSelectedTeamId(teams[0].id)
    }
  }, [tab, teams, selectedTeamId])

  useEffect(() => {
    if (tab === 'people' && contacts.length > 0 && !selectedContactId) {
      setSelectedContactId(contacts[0].id)
    }
  }, [tab, contacts, selectedContactId])

  async function createTeam() {
    if (!newTeamName.trim()) return
    try {
      const id = await window.api.createTeam(newTeamName.trim())
      setNewTeamName('')
      setShowNewTeam(false)
      await loadTeams()
      setSelectedTeamId(id)
    } catch (err) {
      console.error('[OrgPage] createTeam failed:', err)
    }
  }

  async function createContact() {
    if (!newContactName.trim()) return
    try {
      const id = await window.api.createContact({
        name: newContactName.trim(),
        role: newContactRole.trim(),
        email: '', phone: '', notes: '',
      })
      setNewContactName('')
      setNewContactRole('')
      setShowNewContact(false)
      loadContacts()
      setSelectedContactId(id)
    } catch (err) {
      console.error('[OrgPage] createContact failed:', err)
    }
  }

  async function deleteTeam(id: string) {
    try {
      await window.api.deleteTeam(id)
      setSelectedTeamId(null)
      loadTeams()
    } catch (err) {
      console.error('[OrgPage] deleteTeam failed:', err)
    }
  }

  async function deleteContact(id: string) {
    try {
      await window.api.deleteContact(id)
      setSelectedContactId(null)
      loadContacts()
    } catch (err) {
      console.error('[OrgPage] deleteContact failed:', err)
    }
  }

  function navigateToContact(contactId: string) {
    setTab('people')
    setSelectedContactId(contactId)
  }

  function navigateToTeam(teamId: string) {
    setTab('teams')
    setSelectedTeamId(teamId)
  }

  const filteredTeams = teams.filter((t) => t.name.toLowerCase().includes(search.toLowerCase()))
  const filteredContacts = contacts.filter(
    (c) =>
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      (c.role ?? '').toLowerCase().includes(search.toLowerCase())
  )

  const selectedTeam = teams.find((t) => t.id === selectedTeamId)
  const selectedContact = contacts.find((c) => c.id === selectedContactId)

  return (
    <div className="flex h-full overflow-hidden">
      {/* Index Panel */}
      <div className="w-[260px] flex-shrink-0 glass border-r border-white/5 flex flex-col">
        {/* Header */}
        <div className="flex-shrink-0 px-4 pt-4 pb-3">
          <div className="flex items-center gap-2 mb-3">
            <Network className="w-4 h-4 text-cyan-400" />
            <span className="text-xs font-semibold text-text-secondary uppercase tracking-wide flex-1">Org</span>
            <button
              onClick={() => { if (tab === 'teams') setShowNewTeam(true); else setShowNewContact(true) }}
              className="w-6 h-6 rounded-lg flex items-center justify-center text-text-tertiary hover:text-cyan-400 hover:bg-cyan-500/10 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Tab switcher */}
          <div className="flex glass rounded-xl p-0.5 gap-0.5">
            <button
              onClick={() => { setTab('teams'); setSearch('') }}
              className={cn(
                'flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition-all',
                tab === 'teams'
                  ? 'bg-cyan-500/15 text-cyan-400'
                  : 'text-text-tertiary hover:text-text-secondary'
              )}
            >
              <Users className="w-3 h-3" /> Teams
            </button>
            <button
              onClick={() => { setTab('people'); setSearch('') }}
              className={cn(
                'flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium transition-all',
                tab === 'people'
                  ? 'bg-cyan-500/15 text-cyan-400'
                  : 'text-text-tertiary hover:text-text-secondary'
              )}
            >
              <UserCircle className="w-3 h-3" /> People
            </button>
          </div>

          {/* Search (people tab only) */}
          {tab === 'people' && (
            <div className="flex items-center gap-2 mt-2 px-2.5 py-1.5 glass rounded-xl">
              <Search className="w-3 h-3 text-text-tertiary flex-shrink-0" />
              <input
                type="text"
                placeholder="Search…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="flex-1 bg-transparent text-xs text-text-primary placeholder:text-text-tertiary outline-none"
              />
            </div>
          )}
        </div>

        {/* New team inline form */}
        {showNewTeam && tab === 'teams' && (
          <div className="mx-3 mb-2 glass rounded-xl p-3 space-y-2">
            <input
              autoFocus
              type="text"
              placeholder="Team name"
              value={newTeamName}
              onChange={(e) => setNewTeamName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') createTeam(); if (e.key === 'Escape') setShowNewTeam(false) }}
              className="w-full bg-transparent text-xs text-text-primary placeholder:text-text-tertiary outline-none border-b border-white/10 pb-1"
            />
            <div className="flex gap-1.5">
              <button onClick={createTeam} className="flex-1 py-1 text-[10px] rounded-lg bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25 transition-colors">
                Create
              </button>
              <button onClick={() => setShowNewTeam(false)} className="flex-1 py-1 text-[10px] rounded-lg hover:bg-white/5 text-text-tertiary transition-colors">
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* New contact inline form */}
        {showNewContact && tab === 'people' && (
          <div className="mx-3 mb-2 glass rounded-xl p-3 space-y-2">
            <input
              autoFocus
              type="text"
              placeholder="Name"
              value={newContactName}
              onChange={(e) => setNewContactName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') createContact(); if (e.key === 'Escape') setShowNewContact(false) }}
              className="w-full bg-transparent text-xs text-text-primary placeholder:text-text-tertiary outline-none border-b border-white/10 pb-1"
            />
            <input
              type="text"
              placeholder="Role (optional)"
              value={newContactRole}
              onChange={(e) => setNewContactRole(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') createContact(); if (e.key === 'Escape') setShowNewContact(false) }}
              className="w-full bg-transparent text-xs text-text-primary placeholder:text-text-tertiary outline-none border-b border-white/10 pb-1"
            />
            <div className="flex gap-1.5">
              <button onClick={createContact} className="flex-1 py-1 text-[10px] rounded-lg bg-cyan-500/15 text-cyan-400 hover:bg-cyan-500/25 transition-colors">
                Create
              </button>
              <button onClick={() => setShowNewContact(false)} className="flex-1 py-1 text-[10px] rounded-lg hover:bg-white/5 text-text-tertiary transition-colors">
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* List */}
        <div className="flex-1 overflow-y-auto px-2 pb-3">
          {tab === 'teams' ? (
            filteredTeams.length === 0 ? (
              <p className="text-xs text-text-tertiary text-center py-6">No teams yet</p>
            ) : (
              filteredTeams.map((team) => (
                <button
                  key={team.id}
                  onClick={() => setSelectedTeamId(team.id)}
                  className={cn(
                    'w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-left group',
                    selectedTeamId === team.id
                      ? 'bg-cyan-500/10 text-cyan-400'
                      : 'hover:bg-white/5 text-text-secondary'
                  )}
                >
                  <div className={cn(
                    'w-2 h-2 rounded-full flex-shrink-0',
                    selectedTeamId === team.id ? 'bg-cyan-400' : 'bg-text-tertiary'
                  )} />
                  <span className="flex-1 text-xs font-medium truncate">{team.name}</span>
                  <span className="text-[10px] text-text-tertiary flex-shrink-0">
                    {memberCounts[team.id] ?? 0}
                  </span>
                  <ChevronRight className="w-3 h-3 text-text-tertiary opacity-0 group-hover:opacity-100 transition-opacity" />
                </button>
              ))
            )
          ) : (
            filteredContacts.length === 0 ? (
              <p className="text-xs text-text-tertiary text-center py-6">No contacts yet</p>
            ) : (
              filteredContacts.map((contact) => (
                <button
                  key={contact.id}
                  onClick={() => setSelectedContactId(contact.id)}
                  className={cn(
                    'w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl transition-all text-left group',
                    selectedContactId === contact.id
                      ? 'bg-cyan-500/10'
                      : 'hover:bg-white/5'
                  )}
                >
                  <div className={cn(
                    'w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold flex-shrink-0',
                    avatarColor(contact.name)
                  )}>
                    {getInitials(contact.name)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className={cn('text-xs font-medium truncate', selectedContactId === contact.id ? 'text-cyan-400' : 'text-text-primary')}>
                      {contact.name}
                    </p>
                    {contact.role && (
                      <p className="text-[10px] text-text-tertiary truncate">{contact.role}</p>
                    )}
                  </div>
                </button>
              ))
            )
          )}
        </div>
      </div>

      {/* Content Pane */}
      <main className="flex-1 overflow-hidden">
        {tab === 'teams' ? (
          selectedTeam ? (
            <TeamDetail
              key={selectedTeam.id}
              team={selectedTeam}
              onDelete={deleteTeam}
              onNavigateToContact={navigateToContact}
            />
          ) : (
            <EmptyState
              icon={<Users className="w-8 h-8 text-text-tertiary" />}
              message={teams.length === 0 ? 'Create a team to get started' : 'Select a team'}
              action={teams.length === 0 ? { label: 'New Team', onClick: () => setShowNewTeam(true) } : undefined}
            />
          )
        ) : (
          selectedContact ? (
            <PersonDetail
              key={selectedContact.id}
              contact={selectedContact}
              onDelete={deleteContact}
              onNavigateToTeam={navigateToTeam}
            />
          ) : (
            <EmptyState
              icon={<UserCircle className="w-8 h-8 text-text-tertiary" />}
              message={contacts.length === 0 ? 'Add a contact to get started' : 'Select a person'}
              action={contacts.length === 0 ? { label: 'New Contact', onClick: () => setShowNewContact(true) } : undefined}
            />
          )
        )}
      </main>
    </div>
  )
}

// ── Empty state ───────────────────────────────────────────────

function EmptyState({
  icon,
  message,
  action,
}: {
  icon: React.ReactNode
  message: string
  action?: { label: string; onClick: () => void }
}): React.JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center h-full gap-3 text-center p-8">
      {icon}
      <p className="text-sm text-text-tertiary">{message}</p>
      {action && (
        <button
          onClick={action.onClick}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 text-xs font-medium hover:bg-cyan-500/20 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" /> {action.label}
        </button>
      )}
    </div>
  )
}
