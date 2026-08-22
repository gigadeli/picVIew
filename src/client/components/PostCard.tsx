import { useState } from 'react'
import { Link } from 'react-router'
import type { Post } from '../../shared/types'
import { relativeTime } from '../lib/format'
import ImageGrid from './ImageGrid'
import Lightbox from './Lightbox'
import ReactionBar from './ReactionBar'

export default function PostCard({ post }: { post: Post }) {
  const [lightbox, setLightbox] = useState<number | null>(null)

  return (
    <article className="rounded-2xl border border-ink-200 bg-white p-3 shadow-sm dark:border-ink-800 dark:bg-ink-800/40">
      <header className="mb-2 flex items-baseline gap-2 px-1">
        <span className="text-sm font-medium">{post.author.displayName}</span>
        {post.isMine && (
          <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[11px] text-ink-600 dark:bg-ink-800 dark:text-ink-400">
            自分
          </span>
        )}
        <Link
          to={`/post/${post.id}`}
          className="ml-auto text-xs text-ink-400 hover:text-ink-600"
          title={new Date(post.createdAt).toLocaleString('ja-JP')}
        >
          {relativeTime(post.createdAt)}
        </Link>
      </header>

      <ImageGrid images={post.images} onOpen={setLightbox} />

      {post.caption && (
        <p className="mt-3 px-1 text-[15px] leading-relaxed whitespace-pre-wrap">{post.caption}</p>
      )}

      <footer className="mt-3 flex items-center gap-3 px-1">
        <ReactionBar post={post} />
        <Link
          to={`/post/${post.id}`}
          className="ml-auto shrink-0 text-sm text-ink-400 hover:text-accent"
        >
          コメント {post.commentCount}
        </Link>
      </footer>

      {lightbox !== null && (
        <Lightbox
          images={post.images}
          index={lightbox}
          onClose={() => setLightbox(null)}
          onIndexChange={setLightbox}
        />
      )}
    </article>
  )
}
