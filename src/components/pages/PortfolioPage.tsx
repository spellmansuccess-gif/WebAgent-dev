import React, { useEffect, useRef, useState } from 'react'
import { Image, Upload, X, Trash2, ChevronLeft, ChevronRight, ZoomIn } from 'lucide-react'
import { cn } from '../../lib/utils'
import { usePortfolioStore } from '../../store/portfolio.store'
import type { PortfolioPhoto } from '../../types/global'

export function PortfolioPage(): React.JSX.Element {
  const { photos, loading, setPhotos, setLoading, addPhoto, removePhoto } = usePortfolioStore()
  const [imageCache, setImageCache] = useState<Record<string, string>>({})
  const [lightboxId, setLightboxId] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  // Track which IDs have been requested to prevent concurrent duplicate fetches
  const requestedIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    async function load() {
      setLoading(true)
      try { setPhotos((await window.api.getPortfolioPhotos()) as PortfolioPhoto[]) }
      finally { setLoading(false) }
    }
    load()
  }, [])

  // Load images for all photos as they come in.
  // Uses a ref to gate requests so concurrent effect runs never fetch the same photo twice.
  useEffect(() => {
    let cancelled = false
    photos.forEach(async (p) => {
      if (requestedIdsRef.current.has(p.id)) return
      requestedIdsRef.current.add(p.id)
      try {
        const data = await window.api.readPortfolioPhoto(p.id)
        if (data && !cancelled) setImageCache((prev) => ({ ...prev, [p.id]: data as string }))
      } catch (err) {
        console.error('[PortfolioPage] readPortfolioPhoto failed:', err)
        // Allow retry on next effect run
        requestedIdsRef.current.delete(p.id)
      }
    })
    return () => { cancelled = true }
  }, [photos])

  async function handleUpload() {
    setUploading(true)
    try {
      const photo = await window.api.addPortfolioPhoto()
      if (photo) {
        const p = photo as PortfolioPhoto
        // Mark as requested before addPhoto triggers the photos effect, preventing a duplicate fetch
        requestedIdsRef.current.add(p.id)
        addPhoto(p)
        const data = await window.api.readPortfolioPhoto(p.id)
        if (data) setImageCache((prev) => ({ ...prev, [p.id]: data as string }))
      }
    } finally {
      setUploading(false)
    }
  }

  async function handleDelete(id: string, e: React.MouseEvent) {
    e.stopPropagation()
    try {
      await window.api.deletePortfolioPhoto(id)
      removePhoto(id)
      requestedIdsRef.current.delete(id)
      setImageCache((prev) => { const next = { ...prev }; delete next[id]; return next })
      if (lightboxId === id) setLightboxId(null)
    } catch (err) {
      console.error('[PortfolioPage] deletePortfolioPhoto failed:', err)
    }
  }

  // Lightbox navigation
  const lightboxIndex = lightboxId ? photos.findIndex((p) => p.id === lightboxId) : -1
  const prevPhoto = lightboxIndex > 0 ? photos[lightboxIndex - 1] : null
  const nextPhoto = lightboxIndex < photos.length - 1 ? photos[lightboxIndex + 1] : null

  // Use refs so the keydown handler is registered once and never re-registered on nav changes
  const lightboxIdRef = useRef<string | null>(null)
  const prevPhotoRef = useRef<PortfolioPhoto | null>(null)
  const nextPhotoRef = useRef<PortfolioPhoto | null>(null)
  lightboxIdRef.current = lightboxId
  prevPhotoRef.current = prevPhoto
  nextPhotoRef.current = nextPhoto

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (!lightboxIdRef.current) return
      if (e.key === 'Escape') setLightboxId(null)
      if (e.key === 'ArrowLeft' && prevPhotoRef.current) setLightboxId(prevPhotoRef.current.id)
      if (e.key === 'ArrowRight' && nextPhotoRef.current) setLightboxId(nextPhotoRef.current.id)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  const lightboxPhoto = lightboxId ? photos.find((p) => p.id === lightboxId) : null

  return (
    <div className="h-full flex flex-col bg-bg-primary">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border-default flex-shrink-0">
        <div className="flex items-center gap-2">
          <Image className="w-5 h-5 text-accent-cyan" />
          <h1 className="text-base font-semibold text-text-primary">Portfolio</h1>
          {photos.length > 0 && (
            <span className="text-xs text-text-tertiary bg-bg-tertiary px-2 py-0.5 rounded-full">
              {photos.length} {photos.length === 1 ? 'photo' : 'photos'}
            </span>
          )}
        </div>
        <button
          onClick={handleUpload}
          disabled={uploading}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-accent-cyan/10 hover:bg-accent-cyan/20 text-accent-cyan text-sm font-medium transition-colors disabled:opacity-50"
        >
          <Upload className="w-3.5 h-3.5" />
          {uploading ? 'Uploading…' : 'Upload Photo'}
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6">
        {loading && (
          <div className="flex items-center justify-center h-48">
            <div className="w-5 h-5 border-2 border-accent-cyan border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {!loading && photos.length === 0 && (
          <div className="flex flex-col items-center justify-center h-64 text-center">
            <Image className="w-14 h-14 mb-4 text-text-tertiary opacity-20" />
            <p className="text-sm font-medium text-text-secondary mb-1">No photos yet</p>
            <p className="text-xs text-text-tertiary mb-4">Upload your favorite pictures to build your portfolio</p>
            <button
              onClick={handleUpload}
              className="flex items-center gap-2 px-4 py-2 rounded-md bg-accent-cyan/10 hover:bg-accent-cyan/20 text-accent-cyan text-sm font-medium transition-colors"
            >
              <Upload className="w-4 h-4" />
              Upload your first photo
            </button>
          </div>
        )}

        {!loading && photos.length > 0 && (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
            {photos.map((photo) => {
              const src = imageCache[photo.id]
              return (
                <div
                  key={photo.id}
                  className="group relative rounded-lg overflow-hidden bg-bg-secondary border border-border-default aspect-square cursor-pointer hover:border-accent-cyan/40 transition-all"
                  onClick={() => setLightboxId(photo.id)}
                >
                  {src ? (
                    <img
                      src={src}
                      alt={photo.title || photo.original_name}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <div className="w-5 h-5 border-2 border-accent-cyan/30 border-t-accent-cyan rounded-full animate-spin" />
                    </div>
                  )}

                  {/* Overlay on hover */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity">
                    <div className="absolute bottom-0 left-0 right-0 p-3">
                      {photo.title && (
                        <p className="text-xs text-white font-medium truncate">{photo.title}</p>
                      )}
                    </div>
                    <div className="absolute top-2 right-2 flex gap-1">
                      <button
                        onClick={(e) => { e.stopPropagation(); setLightboxId(photo.id) }}
                        className="p-1.5 rounded-md bg-black/40 hover:bg-black/60 text-white transition-colors"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={(e) => handleDelete(photo.id, e)}
                        className="p-1.5 rounded-md bg-black/40 hover:bg-red-500/70 text-white transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Lightbox */}
      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center"
          onClick={() => setLightboxId(null)}
        >
          {/* Close */}
          <button
            onClick={() => setLightboxId(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>

          {/* Prev */}
          {prevPhoto && (
            <button
              onClick={(e) => { e.stopPropagation(); setLightboxId(prevPhoto.id) }}
              className="absolute left-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
          )}

          {/* Image */}
          <div
            className="max-w-5xl max-h-[90vh] flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            {imageCache[lightboxPhoto.id] ? (
              <img
                src={imageCache[lightboxPhoto.id]}
                alt={lightboxPhoto.title || lightboxPhoto.original_name}
                className="max-h-[80vh] max-w-full rounded-lg object-contain"
              />
            ) : (
              <div className="w-64 h-64 flex items-center justify-center">
                <div className="w-8 h-8 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              </div>
            )}
            {(lightboxPhoto.title || lightboxPhoto.description) && (
              <div className="text-center">
                {lightboxPhoto.title && (
                  <p className="text-white font-medium">{lightboxPhoto.title}</p>
                )}
                {lightboxPhoto.description && (
                  <p className="text-white/60 text-sm mt-0.5">{lightboxPhoto.description}</p>
                )}
              </div>
            )}
            <p className="text-white/30 text-xs">
              {lightboxIndex + 1} / {photos.length}
            </p>
          </div>

          {/* Next */}
          {nextPhoto && (
            <button
              onClick={(e) => { e.stopPropagation(); setLightboxId(nextPhoto.id) }}
              className="absolute right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
