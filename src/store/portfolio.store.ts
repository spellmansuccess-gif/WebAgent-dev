import { create } from 'zustand'
import type { PortfolioPhoto } from '../types/global'

interface PortfolioState {
  photos: PortfolioPhoto[]
  loading: boolean
  setPhotos: (photos: PortfolioPhoto[]) => void
  setLoading: (loading: boolean) => void
  addPhoto: (photo: PortfolioPhoto) => void
  removePhoto: (id: string) => void
}

export const usePortfolioStore = create<PortfolioState>((set) => ({
  photos: [],
  loading: false,
  setPhotos: (photos) => set({ photos }),
  setLoading: (loading) => set({ loading }),
  addPhoto: (photo) => set((s) => ({ photos: [photo, ...s.photos] })),
  removePhoto: (id) => set((s) => ({ photos: s.photos.filter((p) => p.id !== id) }))
}))
