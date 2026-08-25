import { useCallback, useEffect, useRef, useState } from 'react'
import { ALLOWED_MIME, MAX_IMAGES } from '../../shared/constants'
import { formatBytes } from '../lib/format'
import { prepareImage, type PreparedImage } from '../lib/resizeImage'

export default function Uploader({
  images,
  onChange,
}: {
  images: PreparedImage[]
  onChange: (next: PreparedImage[]) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // アンマウント時に object URL を解放する
  useEffect(() => {
    return () => {
      for (const img of images) URL.revokeObjectURL(img.previewUrl)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const accept = useCallback(
    async (files: FileList | File[]) => {
      setError(null)
      const incoming = Array.from(files).filter((f) => f.type.startsWith('image/'))
      if (incoming.length === 0) return

      const room = MAX_IMAGES - images.length
      if (room <= 0) {
        setError(`画像は最大${MAX_IMAGES}枚までです`)
        return
      }

      setBusy(true)
      try {
        // 縮小と WebP 変換はブラウザ側で行う（転送量とEXIF対策）
        const prepared = await Promise.all(incoming.slice(0, room).map(prepareImage))
        onChange([...images, ...prepared])
        if (incoming.length > room) {
          setError(`${MAX_IMAGES}枚を超えた分は取り込みませんでした`)
        }
      } catch (e) {
        // 「圧縮しても上限に収まらない」は原因が具体的なので、そのまま見せる
        setError(
          e instanceof Error && e.message
            ? e.message
            : '画像を読み込めませんでした。別のファイルで試してください',
        )
      } finally {
        setBusy(false)
      }
    },
    [images, onChange],
  )

  const remove = (i: number) => {
    const target = images[i]
    if (target) URL.revokeObjectURL(target.previewUrl)
    onChange(images.filter((_, idx) => idx !== i))
  }

  const move = (from: number, to: number) => {
    if (to < 0 || to >= images.length) return
    const next = [...images]
    const [moved] = next.splice(from, 1)
    if (moved) next.splice(to, 0, moved)
    onChange(next)
  }

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          void accept(e.dataTransfer.files)
        }}
        onClick={() => inputRef.current?.click()}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-8 text-center transition ${
          dragging
            ? 'border-accent bg-accent/5'
            : 'border-ink-200 hover:border-ink-400 dark:border-ink-800'
        }`}
      >
        <p className="text-sm font-medium">
          {busy ? '画像を処理中…' : 'クリック、またはドラッグ&ドロップ'}
        </p>
        <p className="mt-1 text-xs text-ink-400">
          最大{MAX_IMAGES}枚 ／ {images.length} 枚選択中 ／ 送信前に自動で縮小されます
        </p>

        <input
          ref={inputRef}
          type="file"
          accept={ALLOWED_MIME.join(',')}
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) void accept(e.target.files)
            e.target.value = ''
          }}
        />
      </div>

      {error && <p className="mt-2 text-sm text-amber-600">{error}</p>}

      {images.length > 0 && (
        <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {images.map((img, i) => (
            <li
              key={img.previewUrl}
              className="group relative overflow-hidden rounded-xl border border-ink-200 dark:border-ink-800"
            >
              <img src={img.previewUrl} alt="" className="aspect-square w-full object-cover" />

              <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-black/55 px-1.5 py-1 text-[11px] text-white opacity-0 transition group-hover:opacity-100">
                <div className="flex gap-1">
                  <button type="button" onClick={() => move(i, i - 1)} aria-label="前へ">
                    ←
                  </button>
                  <button type="button" onClick={() => move(i, i + 1)} aria-label="後ろへ">
                    →
                  </button>
                </div>
                <button type="button" onClick={() => remove(i)} aria-label="削除">
                  ✕
                </button>
              </div>

              <span className="absolute left-1.5 top-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[10px] text-white tabular-nums">
                {formatBytes(img.originalSize)} → {formatBytes(img.file.size)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
