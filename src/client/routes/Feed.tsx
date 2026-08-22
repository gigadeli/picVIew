import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import PostCard from '../components/PostCard'
import { useFeed } from '../lib/queries'

export default function Feed() {
  const { data, isPending, error, fetchNextPage, hasNextPage, isFetchingNextPage } = useFeed()
  const sentinel = useRef<HTMLDivElement>(null)

  // IntersectionObserver で無限スクロール
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) {
          void fetchNextPage()
        }
      },
      { rootMargin: '400px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [fetchNextPage, hasNextPage, isFetchingNextPage])

  if (isPending) {
    return (
      <div className="space-y-4">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="h-72 animate-pulse rounded-2xl bg-ink-100 dark:bg-ink-800/50"
          />
        ))}
      </div>
    )
  }

  if (error) {
    return (
      <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
        フィードを取得できませんでした: {error.message}
      </p>
    )
  }

  const posts = data.pages.flatMap((p) => p.items)

  if (posts.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-ink-200 px-6 py-12 text-center dark:border-ink-800">
        <p className="text-sm text-ink-600 dark:text-ink-400">まだ投稿がありません。</p>
        <Link
          to="/new"
          className="mt-3 inline-block rounded-full bg-accent px-4 py-2 text-sm font-medium text-white"
        >
          最初の写真を投稿する
        </Link>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {posts.map((post) => (
        <PostCard key={post.id} post={post} />
      ))}

      <div ref={sentinel} className="h-8" />

      {isFetchingNextPage && (
        <p className="py-2 text-center text-sm text-ink-400">読み込み中…</p>
      )}
      {!hasNextPage && (
        <p className="py-2 text-center text-xs text-ink-400">これで全部です</p>
      )}
    </div>
  )
}
