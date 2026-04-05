import React, { useEffect, useState } from 'react'
import { X, Search, Check } from 'lucide-react'
import type { Contact, Team } from '../../types/global'
import { cn } from '../../lib/utils'

interface AddToTeamProps {
  mode: 'add-to-team'
  teamId: string
  teamName: string
  onConfirm: (contacts: Contact[]) => void
  onClose: () => void
}

interface AddToContactProps {
  mode: 'add-to-contact'
  contactId: string
  contactName: string
  onConfirm: (teams: Team[]) => void
  onClose: () => void
}

type MemberPickerModalProps = AddToTeamProps | AddToContactProps

export function MemberPickerModal(props: MemberPickerModalProps): React.JSX.Element {
  const { onClose } = props
  const [search, setSearch] = useState('')
  const [contacts, setContacts] = useState<Contact[]>([])
  const [teams, setTeams] = useState<Team[]>([])
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (props.mode === 'add-to-team') {
      window.api.getContacts().then(setContacts).catch((err) => {
        console.error('[MemberPickerModal] getContacts failed:', err)
      })
    } else {
      window.api.getTeams().then(setTeams).catch((err) => {
        console.error('[MemberPickerModal] getTeams failed:', err)
      })
    }
  }, [props.mode])

  const items: Array<{ id: string; label: string; sub: string }> =
    props.mode === 'add-to-team'
      ? contacts.map((c) => ({ id: c.id, label: c.name, sub: c.role ?? '' }))
      : teams.map((t) => ({ id: t.id, label: t.name, sub: t.description ?? '' }))

  const filtered = items.filter(
    (i) =>
      i.label.toLowerCase().includes(search.toLowerCase()) ||
      i.sub.toLowerCase().includes(search.toLowerCase())
  )

  function toggleId(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function handleConfirm() {
    if (props.mode === 'add-to-team') {
      const selected = contacts.filter((c) => selectedIds.has(c.id))
      props.onConfirm(selected)
    } else {
      const selected = teams.filter((t) => selectedIds.has(t.id))
      props.onConfirm(selected)
    }
  }

  const title =
    props.mode === 'add-to-team'
      ? `Add Members to ${props.teamName}`
      : `Add ${props.contactName} to Team`

  const confirmLabel =
    selectedIds.size === 0
      ? 'Select items'
      : props.mode === 'add-to-team'
      ? `Add ${selectedIds.size} member${selectedIds.size > 1 ? 's' : ''} →`
      : `Add to ${selectedIds.size} team${selectedIds.size > 1 ? 's' : ''} →`

  function getInitials(name: string): string {
    return name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .slice(0, 2)
      .toUpperCase()
  }

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center">
      <div className="glass-modal rounded-2xl w-[480px] max-h-[600px] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <h2 className="text-sm font-semibold text-text-primary">{title}</h2>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-text-tertiary hover:text-text-primary hover:bg-white/5 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search */}
        <div className="px-4 py-3 border-b border-white/5">
          <div className="flex items-center gap-2 px-3 py-2 glass rounded-xl">
            <Search className="w-3.5 h-3.5 text-text-tertiary flex-shrink-0" />
            <input
              autoFocus
              type="text"
              placeholder={props.mode === 'add-to-team' ? 'Search contacts…' : 'Search teams…'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="flex-1 bg-transparent text-xs text-text-primary placeholder:text-text-tertiary outline-none"
            />
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto py-2">
          {filtered.length === 0 ? (
            <p className="text-xs text-text-tertiary text-center py-8">No results</p>
          ) : (
            filtered.map((item) => {
              const isSelected = selectedIds.has(item.id)
              return (
                <button
                  key={item.id}
                  onClick={() => toggleId(item.id)}
                  className={cn(
                    'w-full flex items-center gap-3 px-4 py-2.5 hover:bg-white/5 transition-colors text-left',
                    isSelected && 'bg-cyan-500/8'
                  )}
                >
                  <div
                    className={cn(
                      'w-8 h-8 rounded-full flex items-center justify-center text-[10px] font-bold flex-shrink-0',
                      isSelected ? 'bg-cyan-500/20 text-cyan-400' : 'bg-white/5 text-text-secondary'
                    )}
                  >
                    {getInitials(item.label)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-text-primary truncate">{item.label}</p>
                    {item.sub && (
                      <p className="text-[10px] text-text-tertiary truncate">{item.sub}</p>
                    )}
                  </div>
                  <div
                    className={cn(
                      'w-5 h-5 rounded-md border flex items-center justify-center flex-shrink-0 transition-all',
                      isSelected
                        ? 'bg-cyan-500 border-cyan-500'
                        : 'border-border-default bg-transparent'
                    )}
                  >
                    {isSelected && <Check className="w-3 h-3 text-white" />}
                  </div>
                </button>
              )
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-white/10">
          <button
            onClick={onClose}
            className="px-4 py-2 text-xs text-text-secondary hover:text-text-primary transition-colors rounded-lg hover:bg-white/5"
          >
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            disabled={selectedIds.size === 0}
            className="px-4 py-2 text-xs font-medium rounded-xl bg-cyan-500/20 border border-cyan-500/30 text-cyan-400 hover:bg-cyan-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
