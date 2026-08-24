import { useState, type ReactNode } from 'react'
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
      <span
        className="hidden text-sm text-ink-400 sm:inline"
        title="投稿すると名前が割り当てられます"
      >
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
        className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 text-sm text-ink-100 transition hover:bg-ink-800"
        title="表示名を変更"
      >
        <span className="grid h-7 w-7 place-items-center rounded-full bg-accent/20 text-xs font-semibold text-accent">
          {user.displayName.slice(0, 1)}
        </span>
        <span className="hidden max-w-[10rem] truncate sm:inline">{user.displayName}</span>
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
        className="w-32 rounded-md border border-ink-800 bg-ink-900 px-2 py-1 text-sm text-ink-100 outline-none focus:border-accent"
      />
      <button type="submit" className="text-sm font-medium text-accent">
        保存
      </button>
    </form>
  )
}

// --- サイドバーのナビ ---------------------------------------------------------

function NavItem({ to, icon, children }: { to: string; icon: ReactNode; children: ReactNode }) {
  return (
    <NavLink
      to={to}
      end
      className={({ isActive }) =>
        'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition ' +
        (isActive
          ? 'bg-accent/15 text-ink-100'
          : 'text-ink-400 hover:bg-ink-800 hover:text-ink-100')
      }
    >
      {({ isActive }) => (
        <>
          <span className={isActive ? 'text-accent' : 'text-ink-400'}>{icon}</span>
          <span>{children}</span>
        </>
      )}
    </NavLink>
  )
}

const iconHome = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M3 10.5 12 3l9 7.5" />
    <path d="M5 9.5V21h14V9.5" />
  </svg>
)

const iconUpload = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 16V4" />
    <path d="m7 9 5-5 5 5" />
    <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
  </svg>
)

const iconAdmin = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 3 5 6v5c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z" />
  </svg>
)

function Sidebar() {
  return (
    <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-60 shrink-0 flex-col border-r border-ink-800 bg-ink-900 px-3 py-4 md:flex">
      <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-400">
        メニュー
      </p>
      <nav className="flex flex-col gap-1">
        <NavItem to="/" icon={iconHome}>
          ホーム
        </NavItem>
        <NavItem to="/new" icon={iconUpload}>
          投稿する
        </NavItem>
        <NavItem to="/admin" icon={iconAdmin}>
          管理
        </NavItem>
      </nav>

      <div className="mt-auto rounded-lg border border-ink-800 bg-ink-800/40 p-3 text-xs text-ink-400">
        <span className="inline-flex items-center gap-1.5 font-medium text-ink-100">
          <span className="h-2 w-2 animate-pulse rounded-full bg-accent" />
          picVIew
        </span>
        <p className="mt-1 leading-relaxed">匿名で写真を共有するテストサイトです。</p>
      </div>
    </aside>
  )
}

export default function Layout() {
  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-30 h-14 border-b border-ink-800 bg-ink-900/90 backdrop-blur">
        <div className="flex h-full items-center gap-4 px-4">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent text-white shadow-[0_0_18px_-2px_var(--color-accent)]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <circle cx="9" cy="11" r="2" />
                <path d="m4 18 5-4 4 3 3-2 4 3" />
              </svg>
            </span>
            <span>
              pic<span className="text-accent">VIew</span>
            </span>
          </Link>

          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <DisplayNameEditor />
            <Link
              to="/new"
              className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-accent-strong"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 5v14M5 12h14" />
              </svg>
              <span className="hidden sm:inline">投稿する</span>
            </Link>
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        <Sidebar />

        <main className="min-w-0 flex-1">
          <div className="mx-auto max-w-3xl px-4 py-6">
            <Outlet />
          </div>

          <footer className="mx-auto max-w-3xl px-4 pb-10 text-xs text-ink-400">
            Hono + Vite + React on Cloudflare Workers ／ 匿名投稿のテストサイトです
          </footer>
        </main>
      </div>
    </div>
  )
}
