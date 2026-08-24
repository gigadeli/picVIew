import { useState } from 'react'
import { MAX_COMMENT_LENGTH } from '../../shared/constants'
import { relativeTime } from '../lib/format'
import { useAddComment, useComments, useDeleteComment } from '../lib/queries'

export default function CommentList({ postId }: { postId: string }) {
  const { data, isPending, error } = useComments(postId)
  const add = useAddComment(postId)
  const del = useDeleteComment(postId)
  const [body, setBody] = useState('')

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const text = body.trim()
    if (!text) return
    add.mutate(text, { onSuccess: () => setBody('') })
  }

  return (
    <section className="mt-6">
      <h2 className="mb-3 text-sm font-semibold text-ink-600 dark:text-ink-400">
        コメント {data ? `(${data.length})` : ''}
      </h2>

      {isPending && <p className="text-sm text-ink-400">読み込み中…</p>}
      {error && <p className="text-sm text-red-600">コメントを取得できませんでした</p>}

      <ul className="space-y-3">
        {data?.map((c) => (
          <li
            key={c.id}
            className="rounded-xl border border-ink-200 bg-white px-3 py-2 dark:border-ink-800 dark:bg-ink-800/40"
          >
            <div className="flex items-baseline gap-2">
              <span className="text-sm font-medium">{c.author.displayName}</span>
              <span className="text-xs text-ink-400">{relativeTime(c.createdAt)}</span>
              {c.isMine && (
                <button
                  type="button"
                  onClick={() => del.mutate(c.id)}
                  className="ml-auto text-xs text-ink-400 hover:text-red-600"
                >
                  削除
                </button>
              )}
            </div>
            <p className="mt-1 text-[15px] leading-relaxed whitespace-pre-wrap">{c.body}</p>
          </li>
        ))}
      </ul>

      {data?.length === 0 && !isPending && (
        <p className="text-sm text-ink-400">まだコメントはありません。</p>
      )}

      <form onSubmit={submit} className="mt-4">
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={MAX_COMMENT_LENGTH}
          rows={3}
          placeholder="コメントを書く…"
          className="w-full resize-y rounded-xl border border-ink-200 bg-white px-3 py-2 text-[15px] outline-none focus:border-accent dark:border-ink-800 dark:bg-ink-800/40"
        />
        <div className="mt-2 flex items-center gap-3">
          <span className="text-xs text-ink-400 tabular-nums">
            {body.length} / {MAX_COMMENT_LENGTH}
          </span>
          {add.error && <span className="text-xs text-red-600">{add.error.message}</span>}
          <button
            type="submit"
            disabled={add.isPending || body.trim().length === 0}
            className="ml-auto rounded-md bg-accent px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-accent-strong disabled:opacity-40"
          >
            {add.isPending ? '送信中…' : '送信'}
          </button>
        </div>
      </form>
    </section>
  )
}
