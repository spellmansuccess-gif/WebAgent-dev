import { create } from 'zustand'
import type { CalendarEvent, ItineraryItem } from '../types/global'

interface CalendarState {
  events: CalendarEvent[]
  loading: boolean
  itinerary: Record<string, ItineraryItem[]>   // keyed by trip_id
  setEvents: (events: CalendarEvent[]) => void
  setLoading: (loading: boolean) => void
  addEvent: (event: CalendarEvent) => void
  updateEvent: (id: string, updates: Partial<CalendarEvent>) => void
  removeEvent: (id: string) => void
  setItinerary: (tripId: string, items: ItineraryItem[]) => void
  addItineraryItem: (item: ItineraryItem) => void
  updateItineraryItem: (id: string, updates: Partial<ItineraryItem>) => void
  removeItineraryItem: (id: string, tripId: string) => void
}

export const useCalendarStore = create<CalendarState>((set) => ({
  events: [],
  loading: false,
  itinerary: {},
  setEvents: (events) => set({ events }),
  setLoading: (loading) => set({ loading }),
  addEvent: (event) => set((s) => ({ events: [...s.events, event] })),
  updateEvent: (id, updates) =>
    set((s) => ({ events: s.events.map((e) => (e.id === id ? { ...e, ...updates } : e)) })),
  removeEvent: (id) => set((s) => ({ events: s.events.filter((e) => e.id !== id) })),
  setItinerary: (tripId, items) =>
    set((s) => ({ itinerary: { ...s.itinerary, [tripId]: items } })),
  addItineraryItem: (item) =>
    set((s) => ({
      itinerary: {
        ...s.itinerary,
        [item.trip_id]: [...(s.itinerary[item.trip_id] ?? []), item]
      }
    })),
  updateItineraryItem: (id, updates) =>
    set((s) => {
      const next = { ...s.itinerary }
      for (const tripId of Object.keys(next)) {
        next[tripId] = next[tripId].map((i) => (i.id === id ? { ...i, ...updates } : i))
      }
      return { itinerary: next }
    }),
  removeItineraryItem: (id, tripId) =>
    set((s) => ({
      itinerary: {
        ...s.itinerary,
        [tripId]: (s.itinerary[tripId] ?? []).filter((i) => i.id !== id)
      }
    }))
}))
