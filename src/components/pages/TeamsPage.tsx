import React, { useEffect, useState } from 'react'
import { Users, Plus, Trash2, UserPlus, Loader } from 'lucide-react'
import { useTeamsStore } from '../../store/teams.store'
import type { Team } from '../../types/global'
import { cn } from '../../lib/utils'
import { IndexPanel, PanelRow } from '../layout/IndexPanel'

function StatusDot({ status }: { status: string }): React.JSX.Element {
  return (
    <span className={cn('inline-block w-1.5 h-1.5 rounded-full flex-shrink-0',
      status === 'active' ? 'bg-success' : 'bg-text-tertiary'
    )} />
  )
}

/* ── Index Panel ────────────────────────────────────────────── */
export function TeamsIndexPanel({
  selectedId,
  onSelect,
}: {
  selectedId: string | null
  onSelect: (id: string) => void
}): React.JSX.Element {
  const { teams, loading, setTeams, setLoading } = useTeamsStore()

  useEffect(() => {
    async function load() {
      setLoading(true)
      try { setTeams(await window.api.getTeams()) }
      finally { setLoading(false) }
    }
    load()
  }, [])

  return (
    <IndexPanel
      title="Teams"
      count={teams.length}
      onAdd={() => onSelect('__new')}
    >
      {loading ? (
        <div className="flex justify-center py-8">
          <Loader className="w-4 h-4 text-cyan-400 animate-spin" />
        </div>
      ) : teams.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 gap-2 px-4">
          <Users className="w-8 h-8 text-text-tertiary" />
          <p className="text-xs text-text-tertiary text-center">No teams yet</p>
        </div>
      ) : (
        <div className="p-1.5 space-y-0.5">
          {teams.map((team) => (
            <PanelRow
              key={team.id}
              isActive={selectedId === team.id}
              onClick={() => onSelect(team.id)}
            >
              <Users className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="flex-1 text-sm truncate">{team.name}</span>
              <MemberCountBadge teamId={team.id} />
            </PanelRow>
          ))}
        </div>
      )}
    </IndexPanel>
  )
}

function MemberCountBadge({ teamId }: { teamId: string }): React.JSX.Element {
  const { members } = useTeamsStore()
  const count = members[teamId]?.length ?? 0
  if (count === 0) return <></>
  return (
    <span className="text-[10px] text-text-tertiary bg-bg-tertiary rounded-full px-1.5 py-0.5 flex-shrink-0">
      {count}
    </span>
  )
}

/* ── Content Pane ───────────────────────────────────────────── */
export function TeamsContent({
  selectedId,
  onCreated,
}: {
  selectedId: string | null
  onCreated: (id: string) => void
}): React.JSX.Element {
  const { teams, members, setMembers, addTeam, addMember, removeTeam, removeMember } = useTeamsStore()
  const [showAddMember, setShowAddMember] = useState(false)
  const [memberForm, setMemberForm] = useState({ name: '', role: '', email: '' })
  const [newTeamForm, setNewTeamForm] = useState({ name: '', description: '' })
  const [membersLoaded, setMembersLoaded] = useState<Record<string, boolean>>({})

  const selectedTeam = teams.find((t) => t.id === selectedId)
  const teamMembers = selectedId ? (members[selectedId] || []) : []

  // Load members for selected team
  useEffect(() => {
    if (!selectedId || selectedId === '__new' || membersLoaded[selectedId]) return
    window.api.getTeamMembers(selectedId)
      .then((m) => {
        setMembers(selectedId, m)
        setMembersLoaded((prev) => ({ ...prev, [selectedId]: true }))
      })
      .catch((err) => console.error('[TeamsContent] getTeamMembers failed:', err))
  }, [selectedId])

  // Reset form state on selection change
  useEffect(() => {
    setShowAddMember(false)
    setMemberForm({ name: '', role: '', email: '' })
  }, [selectedId])

  async function handleCreateTeam() {
    if (!newTeamForm.name.trim()) return
    const id = await window.api.createTeam(newTeamForm.name, newTeamForm.description)
    addTeam({ id, name: newTeamForm.name, description: newTeamForm.description, created_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    setNewTeamForm({ name: '', description: '' })
    onCreated(id)
  }

  async function handleAddMember() {
    if (!memberForm.name.trim() || !memberForm.role.trim() || !selectedId) return
    const id = await window.api.addTeamMember(selectedId, {
      name: memberForm.name, role: memberForm.role, email: memberForm.email, status: 'active'
    })
    addMember(selectedId, { id, team_id: selectedId, ...memberForm, status: 'active', created_at: new Date().toISOString() })
    setMemberForm({ name: '', role: '', email: '' })
    setShowAddMember(false)
  }

  async function handleRemoveMember(memberId: string) {
    if (!selectedId) return
    await window.api.removeTeamMember(memberId)
    removeMember(selectedId, memberId)
  }

  async function handleDeleteTeam() {
    if (!selectedId || !selectedTeam) return
    try {
      await window.api.deleteTeam(selectedId)
      removeTeam(selectedId)
    } catch (err) { console.error('[TeamsContent] deleteTeam failed:', err) }
  }

  // Empty state
  if (!selectedId) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-center px-8">
        <Users className="w-10 h-10 text-text-tertiary" />
        <p className="text-sm text-text-secondary font-medium">Select a team</p>
        <p className="text-xs text-text-tertiary">Choose a team from the panel, or click + to create one</p>
      </div>
    )
  }

  // New team form
  if (selectedId === '__new') {
    return (
      <div className="flex flex-col h-full">
        <CommandBar icon={<Users className="w-4 h-4 text-cyan-400" />} title="New Team" />
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-md space-y-4">
            <div className="space-y-3">
              <input
                value={newTeamForm.name}
                onChange={(e) => setNewTeamForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Team name *"
                autoFocus
                onKeyDown={(e) => e.key === 'Enter' && handleCreateTeam()}
                className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 focus:ring-glow transition-colors"
              />
              <input
                value={newTeamForm.description}
                onChange={(e) => setNewTeamForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="Description (optional)"
                className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2.5 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors"
              />
            </div>
            <div className="flex gap-2">
              <button onClick={handleCreateTeam} className="px-4 py-2 rounded-lg bg-accent-cyan text-bg-primary text-sm font-semibold hover:bg-cyan-300 transition-colors no-drag-region">
                Create Team
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // Team detail
  if (!selectedTeam) return <></>

  return (
    <div className="flex flex-col h-full animate-fade-in">
      <CommandBar
        icon={<Users className="w-4 h-4 text-cyan-400" />}
        title={selectedTeam.name}
        subtitle={`${teamMembers.length} member${teamMembers.length !== 1 ? 's' : ''}`}
        actions={
          <button
            onClick={handleDeleteTeam}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs text-text-tertiary hover:text-danger hover:bg-red-500/10 transition-colors no-drag-region"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        }
      />

      <div className="flex-1 overflow-y-auto p-6 selectable">
        <div className="max-w-xl space-y-4">
          {selectedTeam.description && (
            <p className="text-sm text-text-secondary">{selectedTeam.description}</p>
          )}

          {/* Members list */}
          <div className="bg-bg-secondary border border-border-default rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-border-default flex items-center justify-between">
              <span className="text-xs font-semibold text-text-secondary uppercase tracking-wide">Members</span>
              {!showAddMember && (
                <button
                  onClick={() => setShowAddMember(true)}
                  className="flex items-center gap-1.5 text-xs text-text-tertiary hover:text-cyan-400 transition-colors no-drag-region"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Add
                </button>
              )}
            </div>

            <div className="divide-y divide-border-default/50">
              {teamMembers.map((m) => (
                <div key={m.id} className="flex items-center gap-3 px-4 py-3 group">
                  <div className="w-8 h-8 rounded-full bg-cyan-500/10 flex items-center justify-center flex-shrink-0">
                    <span className="text-xs font-bold text-cyan-400">
                      {m.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase()}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-text-primary font-medium truncate">{m.name}</p>
                    <p className="text-xs text-text-tertiary truncate">{m.role}</p>
                  </div>
                  <StatusDot status={m.status} />
                  <button
                    onClick={() => handleRemoveMember(m.id)}
                    className="opacity-0 group-hover:opacity-100 p-1 rounded text-text-tertiary hover:text-danger transition-all no-drag-region"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}

              {teamMembers.length === 0 && !showAddMember && (
                <div className="px-4 py-6 text-center">
                  <p className="text-xs text-text-tertiary">No members yet</p>
                </div>
              )}
            </div>

            {/* Add member form */}
            {showAddMember && (
              <div className="px-4 py-4 border-t border-border-default space-y-2.5 bg-bg-tertiary/50">
                <input
                  value={memberForm.name}
                  onChange={(e) => setMemberForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Name *"
                  autoFocus
                  className="w-full bg-bg-tertiary border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors"
                />
                <div className="flex gap-2">
                  <input
                    value={memberForm.role}
                    onChange={(e) => setMemberForm((f) => ({ ...f, role: e.target.value }))}
                    placeholder="Role *"
                    className="flex-1 bg-bg-tertiary border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors"
                  />
                  <input
                    value={memberForm.email}
                    onChange={(e) => setMemberForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="Email (optional)"
                    className="flex-1 bg-bg-tertiary border border-border-default rounded-lg px-3 py-2 text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-cyan-500/60 transition-colors"
                  />
                </div>
                <div className="flex gap-2">
                  <button onClick={handleAddMember} className="flex-1 py-1.5 rounded-lg bg-accent-cyan text-bg-primary text-xs font-semibold hover:bg-cyan-300 transition-colors no-drag-region">
                    Add Member
                  </button>
                  <button onClick={() => setShowAddMember(false)} className="flex-1 py-1.5 rounded-lg bg-bg-tertiary text-text-secondary text-xs hover:bg-bg-elevated transition-colors no-drag-region">
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/* ── Floating Command Bar ───────────────────────────────────── */
function CommandBar({
  icon,
  title,
  subtitle,
  actions,
}: {
  icon: React.ReactNode
  title: string
  subtitle?: string
  actions?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="mx-4 mt-4 mb-0 px-4 py-2.5 bg-bg-elevated rounded-xl border border-border-default shadow-lg flex items-center gap-3 flex-shrink-0">
      {icon}
      <span className="text-sm font-semibold text-text-primary">{title}</span>
      {subtitle && (
        <>
          <span className="text-text-tertiary/50">·</span>
          <span className="text-xs text-text-tertiary">{subtitle}</span>
        </>
      )}
      {actions && <div className="ml-auto flex items-center gap-1">{actions}</div>}
    </div>
  )
}

/* ── Legacy export (kept for compat) ────────────────────────── */
export function TeamsPage(): React.JSX.Element {
  const [selected, setSelected] = useState<string | null>(null)
  return (
    <div className="flex h-full">
      <div className="w-[260px] border-r border-border-default">
        <TeamsIndexPanel selectedId={selected} onSelect={setSelected} />
      </div>
      <div className="flex-1">
        <TeamsContent selectedId={selected} onCreated={setSelected} />
      </div>
    </div>
  )
}
