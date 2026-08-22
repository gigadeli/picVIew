import { Link } from 'react-router'

export default function NotFound() {
  return (
    <div className="rounded-2xl border border-dashed border-ink-200 px-6 py-16 text-center dark:border-ink-800">
      <p className="text-sm text-ink-600 dark:text-ink-400">ページが見つかりませんでした。</p>
      <Link to="/" className="mt-3 inline-block text-sm text-accent">
        フィードへ戻る
      </Link>
    </div>
  )
}
