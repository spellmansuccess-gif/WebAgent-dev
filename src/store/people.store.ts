import { create } from 'zustand'
import type { Contact } from '../types/global'

interface PeopleState {
  contacts: Contact[]
  loading: boolean
  search: string
  setContacts: (contacts: Contact[]) => void
  setLoading: (loading: boolean) => void
  setSearch: (search: string) => void
  addContact: (contact: Contact) => void
  removeContact: (id: string) => void
  updateContact: (id: string, updates: Partial<Contact>) => void
}

export const usePeopleStore = create<PeopleState>((set) => ({
  contacts: [],
  loading: false,
  search: '',
  setContacts: (contacts) => set({ contacts }),
  setLoading: (loading) => set({ loading }),
  setSearch: (search) => set({ search }),
  addContact: (contact) => set((s) => ({ contacts: [...s.contacts, contact] })),
  removeContact: (id) => set((s) => ({ contacts: s.contacts.filter((c) => c.id !== id) })),
  updateContact: (id, updates) =>
    set((s) => ({
      contacts: s.contacts.map((c) => (c.id === id ? { ...c, ...updates } : c))
    }))
}))
