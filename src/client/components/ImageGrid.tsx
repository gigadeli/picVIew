import type { PostImage } from '../../shared/types'

/**
 * 1〜4枚でレイアウトを切り替える。
 * width/height を img に渡して aspect-ratio を効かせ、読み込み時のレイアウトシフトを防ぐ。
 */
const LAYOUT: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-2',
  4: 'grid-cols-2',
}

export default function ImageGrid({
  images,
  onOpen,
}: {
  images: PostImage[]
  onOpen?: (index: number) => void
}) {
  if (images.length === 0) return null

  const n = Math.min(images.length, 4)
  const single = n === 1

  return (
    <div
      className={`grid gap-1 overflow-hidden rounded-xl bg-ink-100 dark:bg-ink-800 ${LAYOUT[n] ?? 'grid-cols-2'}`}
    >
      {images.slice(0, 4).map((img, i) => {
        // 3枚のときは1枚目を縦2段ぶち抜きにする
        const span = n === 3 && i === 0 ? 'row-span-2' : ''
        return (
          <button
            key={img.id}
            type="button"
            onClick={() => onOpen?.(i)}
            className={`group relative block ${span} cursor-zoom-in overflow-hidden`}
            aria-label={`${i + 1}枚目の画像を拡大`}
          >
            <img
              src={img.url}
              width={img.width}
              height={img.height}
              loading="lazy"
              decoding="async"
              alt=""
              className={`h-full w-full object-cover transition duration-200 group-hover:scale-[1.02] ${
                single ? 'max-h-[70vh]' : 'aspect-square'
              }`}
              style={single ? { aspectRatio: `${img.width} / ${img.height}` } : undefined}
            />
          </button>
        )
      })}
    </div>
  )
}
