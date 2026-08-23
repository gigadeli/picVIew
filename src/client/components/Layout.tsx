import { useState } from 'react'
import { Link, NavLink, Outlet } from 'react-router'
import { useMe, useUpdateDisplayName } from '../lib/queries'
import { MAX_DISPLAY_NAME_LENGTH } from '../../shared/constants'

function DisplayNameEditor() {
  const { data } = useMe()
  const update = useUpdateDisplayName()
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')

  if (!data) return <span className="text-sm text-ink-400">…</span>

  // まだ匿名IDが発行されていない状態。最初の投稿・コメント・リアクションで発行される
  const user = data.user
  if (!user) {
    return (
      <span className="text-sm text-ink-400" title="投稿すると名前が割り当てられます">
        ゲスト
      </span>
    )
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setValue(user.displayName)
          setEditing(true)
        }}
        className="text-sm text-ink-600 hover:text-ink-900 dark:text-ink-400 dark:hover:text-ink-100"
        title="表示名を変更"
      >
        {user.displayName}
      </button>
    )
  }

  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault()
        const name = value.trim()
        if (!name) return
        update.mutate(name, { onSuccess: () => setEditing(false) })
      }}
    >
      <input
        autoFocus
        value={value}
        maxLength={MAX_DISPLAY_NAME_LENGTH}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => setEditing(false)}
        className="w-32 rounded-md border border-ink-200 bg-white px-2 py-1 text-sm dark:border-ink-600 dark:bg-ink-800"
      />
      <button type="submit" className="text-sm text-accent">
        保存
      </button>
    </form>
  )
}

export default function Layout() {
  return (
    <div className="min-h-full">
      <header className="sticky top-0 z-20 border-b border-ink-200/70 bg-ink-50/85 backdrop-blur dark:border-ink-800 dark:bg-ink-900/85">
        <div className="mx-auto flex max-w-3xl items-center gap-4 px-4 py-3">
          <Link to="/" className="text-lg font-semibold tracking-tight">
            pic<span className="text-accent">VIew</span>
          </Link>

          <nav className="flex items-center gap-3 text-sm">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                isActive ? 'font-medium text-ink-900 dark:text-ink-100' : 'text-ink-400'
              }
            >
              フィード
            </NavLink>
          </nav>

          <div className="ml-auto flex items-center gap-3">
            <DisplayNameEditor />
            <Link
              to="/new"
              className="rounded-full bg-accent px-3 py-1.5 text-sm font-medium text-white transition hover:opacity-90"
            >
              投稿する
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-6">
        <Outlet />
      </main>

      <footer className="mx-auto max-w-3xl px-4 pb-10 text-xs text-ink-400">
        Hono + Vite + React on Cloudflare Workers ／ 匿名投稿のテストサイトです
      </footer>
    </div>
  )
}
