import { useState } from 'react'
import { useNavigate } from 'react-router'
import Uploader from '../components/Uploader'
import { MAX_CAPTION_LENGTH } from '../../shared/constants'
import { useCreatePost } from '../lib/queries'
import type { PreparedImage } from '../lib/resizeImage'

export default function NewPost() {
  const navigate = useNavigate()
  const create = useCreatePost()
  const [images, setImages] = useState<PreparedImage[]>([])
  const [caption, setCaption] = useState('')

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (images.length === 0) return
    create.mutate(
      { caption, images },
      { onSuccess: (post) => navigate(`/post/${post.id}`, { replace: true }) },
    )
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <h1 className="text-lg font-semibold">写真を投稿</h1>

      <Uploader images={images} onChange={setImages} />

      <div>
        <textarea
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          maxLength={MAX_CAPTION_LENGTH}
          rows={4}
          placeholder="キャプション（任意）"
          className="w-full resize-y rounded-xl border border-ink-200 bg-white px-3 py-2 text-[15px] outline-none focus:border-accent dark:border-ink-800 dark:bg-ink-800/40"
        />
        <p className="mt-1 text-right text-xs text-ink-400 tabular-nums">
          {caption.length} / {MAX_CAPTION_LENGTH}
        </p>
      </div>

      {create.error && (
        <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {create.error.message}
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="rounded-full border border-ink-200 px-4 py-2 text-sm dark:border-ink-800"
        >
          キャンセル
        </button>
        <button
          type="submit"
          disabled={create.isPending || images.length === 0}
          className="ml-auto rounded-md bg-accent px-5 py-2 text-sm font-semibold text-white transition hover:bg-accent-strong disabled:opacity-40"
        >
          {create.isPending ? 'アップロード中…' : '投稿する'}
        </button>
      </div>
    </form>
  )
}
