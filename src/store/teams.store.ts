import { create } from 'zustand'
import type { Team, TeamMember } from '../types/global'

interface TeamsState {
  teams: Team[]
  members: Record<string, TeamMember[]>
  loading: boolean
  setTeams: (teams: Team[]) => void
  setMembers: (teamId: string, members: TeamMember[]) => void
  setLoading: (loading: boolean) => void
  addTeam: (team: Team) => void
  removeTeam: (id: string) => void
  addMember: (teamId: string, member: TeamMember) => void
  removeMember: (teamId: string, memberId: string) => void
}

export const useTeamsStore = create<TeamsState>((set) => ({
  teams: [],
  members: {},
  loading: false,
  setTeams: (teams) => set({ teams }),
  setMembers: (teamId, members) =>
    set((s) => ({ members: { ...s.members, [teamId]: members } })),
  setLoading: (loading) => set({ loading }),
  addTeam: (team) => set((s) => ({ teams: [...s.teams, team] })),
  removeTeam: (id) => set((s) => ({ teams: s.teams.filter((t) => t.id !== id) })),
  addMember: (teamId, member) =>
    set((s) => ({
      members: {
        ...s.members,
        [teamId]: [...(s.members[teamId] || []), member]
      }
    })),
  removeMember: (teamId, memberId) =>
    set((s) => ({
      members: {
        ...s.members,
        [teamId]: (s.members[teamId] || []).filter((m) => m.id !== memberId)
      }
    }))
}))
