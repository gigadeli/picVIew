import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import CommentList from '../components/CommentList'
import ImageGrid from '../components/ImageGrid'
import Lightbox from '../components/Lightbox'
import ReactionBar from '../components/ReactionBar'
import { MAX_CAPTION_LENGTH } from '../../shared/constants'
import { absoluteTime } from '../lib/format'
import { useDeletePost, usePost, useUpdateCaption } from '../lib/queries'

export default function PostDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const { data: post, isPending, error } = usePost(id)
  const updateCaption = useUpdateCaption(id)
  const deletePost = useDeletePost()

  const [lightbox, setLightbox] = useState<number | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  if (isPending) return <div className="h-96 animate-pulse rounded-2xl bg-ink-100 dark:bg-ink-800/50" />

  if (error || !post) {
    return (
      <div className="rounded-2xl border border-ink-200 px-6 py-12 text-center dark:border-ink-800">
        <p className="text-sm text-ink-600 dark:text-ink-400">
          {error?.message ?? '投稿が見つかりませんでした'}
        </p>
        <Link to="/" className="mt-3 inline-block text-sm text-accent">
          フィードへ戻る
        </Link>
      </div>
    )
  }

  return (
    <div>
      <Link to="/" className="mb-3 inline-block text-sm text-ink-400 transition hover:text-ink-100">
        ← ホーム
      </Link>

      <article className="rounded-xl border border-ink-800 bg-ink-800/40 p-3">
        <header className="mb-2 flex items-center gap-2 px-1">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/20 text-xs font-semibold text-accent">
            {post.author.displayName.slice(0, 1)}
          </span>
          <span className="text-sm font-semibold">{post.author.displayName}</span>
          <span className="text-xs text-ink-400">{absoluteTime(post.createdAt)}</span>

          {post.isMine && (
            <div className="ml-auto flex gap-3 text-xs">
              <button
                type="button"
                onClick={() => {
                  setDraft(post.caption)
                  setEditing(true)
                }}
                className="text-ink-400 hover:text-accent"
              >
                編集
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="text-ink-400 hover:text-red-600"
              >
                削除
              </button>
            </div>
          )}
        </header>

        <ImageGrid images={post.images} onOpen={setLightbox} />

        {editing ? (
          <form
            className="mt-3 px-1"
            onSubmit={(e) => {
              e.preventDefault()
              updateCaption.mutate(draft, { onSuccess: () => setEditing(false) })
            }}
          >
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={MAX_CAPTION_LENGTH}
              rows={3}
              className="w-full resize-y rounded-xl border border-ink-200 bg-white px-3 py-2 text-[15px] dark:border-ink-800 dark:bg-ink-900"
            />
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="rounded-full border border-ink-200 px-3 py-1 text-sm dark:border-ink-800"
              >
                やめる
              </button>
              <button
                type="submit"
                disabled={updateCaption.isPending}
                className="rounded-md bg-accent px-4 py-1 text-sm font-semibold text-white transition hover:bg-accent-strong disabled:opacity-40"
              >
                保存
              </button>
            </div>
          </form>
        ) : (
          post.caption && (
            <p className="mt-3 px-1 text-[15px] leading-relaxed whitespace-pre-wrap">
              {post.caption}
            </p>
          )
        )}

        <footer className="mt-3 px-1">
          <ReactionBar post={post} />
        </footer>
      </article>

      <CommentList postId={post.id} />

      {lightbox !== null && (
        <Lightbox
          images={post.images}
          index={lightbox}
          onClose={() => setLightbox(null)}
          onIndexChange={setLightbox}
        />
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 dark:bg-ink-800">
            <p className="text-sm">この投稿を削除しますか？</p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-full border border-ink-200 px-4 py-1.5 text-sm dark:border-ink-600"
              >
                やめる
              </button>
              <button
                type="button"
                onClick={() =>
                  deletePost.mutate(post.id, { onSuccess: () => navigate('/', { replace: true }) })
                }
                disabled={deletePost.isPending}
                className="rounded-full bg-red-600 px-4 py-1.5 text-sm text-white disabled:opacity-40"
              >
                削除する
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
