import { useEffect } from 'react'
import type { PostImage } from '../../shared/types'

export default function Lightbox({
  images,
  index,
  onClose,
  onIndexChange,
}: {
  images: PostImage[]
  index: number
  onClose: () => void
  onIndexChange: (i: number) => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') onIndexChange((index + 1) % images.length)
      if (e.key === 'ArrowLeft') onIndexChange((index - 1 + images.length) % images.length)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, images.length, onClose, onIndexChange])

  const current = images[index]
  if (!current) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <img
        src={current.url}
        width={current.width}
        height={current.height}
        alt=""
        className="max-h-[90vh] w-auto max-w-full object-contain"
        onClick={(e) => e.stopPropagation()}
      />

      {images.length > 1 && (
        <div
          className="absolute bottom-6 flex items-center gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          {images.map((img, i) => (
            <button
              key={img.id}
              type="button"
              onClick={() => onIndexChange(i)}
              aria-label={`${i + 1}枚目へ`}
              className={`h-2 w-2 rounded-full transition ${
                i === index ? 'bg-white' : 'bg-white/40'
              }`}
            />
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={onClose}
        aria-label="閉じる"
        className="absolute right-4 top-4 rounded-full bg-white/10 px-3 py-1.5 text-sm text-white"
      >
        閉じる
      </button>
    </div>
  )
}
