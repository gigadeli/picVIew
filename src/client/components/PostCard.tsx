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
    <article className="rounded-xl border border-ink-800 bg-ink-800/40 p-3 shadow-sm transition hover:border-accent/40">
      <header className="mb-2 flex items-center gap-2 px-1">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/20 text-xs font-semibold text-accent">
          {post.author.displayName.slice(0, 1)}
        </span>
        <span className="text-sm font-semibold">{post.author.displayName}</span>
        {post.isMine && (
          <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[11px] font-medium text-accent">
            自分
          </span>
        )}
        <Link
          to={`/post/${post.id}`}
          className="ml-auto text-xs text-ink-400 transition hover:text-ink-100"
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
          className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-sm text-ink-400 transition hover:bg-ink-800 hover:text-ink-100"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7A8.38 8.38 0 0 1 4 11.5 8.5 8.5 0 0 1 12.5 3 8.38 8.38 0 0 1 21 11.5z" />
          </svg>
          {post.commentCount}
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
