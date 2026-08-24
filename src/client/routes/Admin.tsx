import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ApiRequestError } from '../api'
import { absoluteTime } from '../lib/format'
import type { AdminPostSummary, AdminUser } from '../../shared/types'
import {
  useAdminDeletePost,
  useAdminLogin,
  useAdminLogout,
  useAdminPosts,
  useAdminSession,
  useAdminUsers,
} from '../lib/adminQueries'

export default function Admin() {
  const { data, isLoading, error } = useAdminSession()

  return (
    <div className="min-h-full bg-ink-50 text-ink-900 dark:bg-ink-900 dark:text-ink-100">
      <div className="mx-auto max-w-6xl px-4 py-6">
        {isLoading ? (
          <p className="text-sm text-ink-400">読み込み中…</p>
        ) : error ? (
          <p className="text-sm text-red-500">
            {error instanceof ApiRequestError ? error.message : '読み込みに失敗しました'}
          </p>
        ) : data?.authenticated ? (
          <Dashboard />
        ) : (
          <LoginForm />
        )}
      </div>
    </div>
  )
}

// --- ログイン ----------------------------------------------------------------

function LoginForm() {
  const login = useAdminLogin()
  const [password, setPassword] = useState('')

  return (
    <div className="mx-auto mt-16 max-w-sm">
      <h1 className="mb-1 text-xl font-semibold">管理画面ログイン</h1>
      <p className="mb-6 text-sm text-ink-400">
        管理者パスワードを入力してください。
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!password) return
          login.mutate(password)
        }}
        className="space-y-3"
      >
        <input
          type="password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="パスワード"
          className="w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm outline-none focus:border-accent dark:border-ink-600 dark:bg-ink-800"
        />

        {login.error && (
          <p className="text-sm text-red-500">
            {login.error instanceof ApiRequestError
              ? login.error.message
              : 'ログインに失敗しました'}
          </p>
        )}

        <button
          type="submit"
          disabled={login.isPending || !password}
          className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white transition hover:opacity-90 disabled:opacity-50"
        >
          {login.isPending ? 'ログイン中…' : 'ログイン'}
        </button>
      </form>

      <Link to="/" className="mt-6 inline-block text-sm text-ink-400 hover:text-ink-600">
        ← サイトに戻る
      </Link>
    </div>
  )
}

// --- ダッシュボード ----------------------------------------------------------

type Tab = 'posts' | 'users'

function Dashboard() {
  const logout = useAdminLogout()
  const [tab, setTab] = useState<Tab>('posts')

  return (
    <div>
      <header className="mb-6 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">
          管理画面
          <span className="ml-2 rounded bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent">
            admin
          </span>
        </h1>
        <div className="ml-auto flex items-center gap-3">
          <Link to="/" className="text-sm text-ink-400 hover:text-ink-600">
            サイトを見る
          </Link>
          <button
            type="button"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
            className="rounded-full border border-ink-200 px-3 py-1.5 text-sm hover:bg-ink-100 disabled:opacity-50 dark:border-ink-600 dark:hover:bg-ink-800"
          >
            ログアウト
          </button>
        </div>
      </header>

      <div className="mb-4 flex gap-2 border-b border-ink-200 dark:border-ink-800">
        <TabButton active={tab === 'posts'} onClick={() => setTab('posts')}>
          投稿
        </TabButton>
        <TabButton active={tab === 'users'} onClick={() => setTab('users')}>
          ユーザー
        </TabButton>
      </div>

      {tab === 'posts' ? <PostsPanel /> : <UsersPanel />}
    </div>
  )
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        'border-b-2 px-4 py-2 text-sm font-medium transition ' +
        (active
          ? 'border-accent text-ink-900 dark:text-ink-100'
          : 'border-transparent text-ink-400 hover:text-ink-600')
      }
    >
      {children}
    </button>
  )
}

// --- 投稿パネル --------------------------------------------------------------

function PostsPanel() {
  const query = useAdminPosts()
  const del = useAdminDeletePost()
  const posts = query.data?.pages.flatMap((p) => p.items) ?? []

  if (query.isLoading) return <PanelMessage>読み込み中…</PanelMessage>
  if (query.error) {
    return (
      <PanelMessage tone="error">
        {query.error instanceof ApiRequestError ? query.error.message : '読み込みに失敗しました'}
      </PanelMessage>
    )
  }
  if (posts.length === 0) return <PanelMessage>投稿はまだありません。</PanelMessage>

  return (
    <div>
      <div className="overflow-x-auto rounded-lg border border-ink-200 dark:border-ink-800">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-ink-100 text-xs uppercase text-ink-400 dark:bg-ink-800">
            <tr>
              <th className="px-3 py-2 font-medium">サムネイル</th>
              <th className="px-3 py-2 font-medium">キャプション</th>
              <th className="px-3 py-2 font-medium">投稿者</th>
              <th className="px-3 py-2 font-medium">投稿日時</th>
              <th className="px-3 py-2 text-right font-medium">画像</th>
              <th className="px-3 py-2 text-right font-medium">コメント</th>
              <th className="px-3 py-2 text-right font-medium">リアクション</th>
              <th className="px-3 py-2 font-medium">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-200 dark:divide-ink-800">
            {posts.map((post) => (
              <PostRow key={post.id} post={post} onDelete={() => del.mutate(post.id)} deleting={del.isPending} />
            ))}
          </tbody>
        </table>
      </div>

      <LoadMore query={query} />
    </div>
  )
}

function PostRow({
  post,
  onDelete,
  deleting,
}: {
  post: AdminPostSummary
  onDelete: () => void
  deleting: boolean
}) {
  const isDeleted = post.deletedAt !== null

  return (
    <tr className={isDeleted ? 'opacity-50' : undefined}>
      <td className="px-3 py-2">
        {post.thumbUrl ? (
          <Link to={`/post/${post.id}`}>
            <img
              src={post.thumbUrl}
              alt=""
              className="h-12 w-12 rounded object-cover"
              loading="lazy"
            />
          </Link>
        ) : (
          <div className="flex h-12 w-12 items-center justify-center rounded bg-ink-100 text-[10px] text-ink-400 dark:bg-ink-800">
            なし
          </div>
        )}
      </td>
      <td className="max-w-[240px] px-3 py-2">
        <div className="truncate" title={post.caption}>
          {post.caption || <span className="text-ink-400">（無題）</span>}
        </div>
        {isDeleted && (
          <span className="mt-1 inline-block rounded bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-500">
            削除済み
          </span>
        )}
      </td>
      <td className="px-3 py-2">
        <span title={post.author.id}>{post.author.displayName}</span>
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-ink-400">{absoluteTime(post.createdAt)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{post.imageCount}</td>
      <td className="px-3 py-2 text-right tabular-nums">{post.commentCount}</td>
      <td className="px-3 py-2 text-right tabular-nums">{post.reactionCount}</td>
      <td className="px-3 py-2">
        {isDeleted ? (
          <span className="text-xs text-ink-400">—</span>
        ) : (
          <button
            type="button"
            disabled={deleting}
            onClick={() => {
              if (confirm('この投稿を削除します。画像・コメント・リアクションも消えます。よろしいですか？')) {
                onDelete()
              }
            }}
            className="rounded border border-red-500/40 px-2 py-1 text-xs font-medium text-red-500 transition hover:bg-red-500/10 disabled:opacity-50"
          >
            削除
          </button>
        )}
      </td>
    </tr>
  )
}

// --- ユーザーパネル ----------------------------------------------------------

function UsersPanel() {
  const query = useAdminUsers()
  const users = query.data?.pages.flatMap((p) => p.items) ?? []

  if (query.isLoading) return <PanelMessage>読み込み中…</PanelMessage>
  if (query.error) {
    return (
      <PanelMessage tone="error">
        {query.error instanceof ApiRequestError ? query.error.message : '読み込みに失敗しました'}
      </PanelMessage>
    )
  }
  if (users.length === 0) return <PanelMessage>ユーザーはまだいません。</PanelMessage>

  return (
    <div>
      <p className="mb-3 text-xs text-ink-400">
        IP アドレスや接続元など個人情報を含みます。取り扱いに注意してください。
      </p>

      <div className="overflow-x-auto rounded-lg border border-ink-200 dark:border-ink-800">
        <table className="w-full min-w-[1100px] text-left text-sm">
          <thead className="bg-ink-100 text-xs uppercase text-ink-400 dark:bg-ink-800">
            <tr>
              <th className="px-3 py-2 font-medium">表示名 / ID</th>
              <th className="px-3 py-2 text-right font-medium">投稿</th>
              <th className="px-3 py-2 text-right font-medium">コメント</th>
              <th className="px-3 py-2 font-medium">最終アクセス</th>
              <th className="px-3 py-2 font-medium">登録日時</th>
              <th className="px-3 py-2 font-medium">IP</th>
              <th className="px-3 py-2 font-medium">地域</th>
              <th className="px-3 py-2 font-medium">回線 (ASN)</th>
              <th className="px-3 py-2 font-medium">端末</th>
              <th className="px-3 py-2 font-medium">OS</th>
              <th className="px-3 py-2 font-medium">ブラウザ</th>
              <th className="px-3 py-2 font-medium">機種</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-200 dark:divide-ink-800">
            {users.map((user) => (
              <UserRow key={user.id} user={user} />
            ))}
          </tbody>
        </table>
      </div>

      <LoadMore query={query} />
    </div>
  )
}

function nullable(v: string | null) {
  return v ?? <span className="text-ink-400">—</span>
}

function UserRow({ user }: { user: AdminUser }) {
  const region = [user.city, user.region, user.country].filter(Boolean).join(', ')

  return (
    <tr>
      <td className="px-3 py-2">
        <div className="font-medium">{user.displayName}</div>
        <div className="font-mono text-[10px] text-ink-400" title={user.id}>
          {user.id.slice(0, 8)}
        </div>
      </td>
      <td className="px-3 py-2 text-right tabular-nums">{user.postCount}</td>
      <td className="px-3 py-2 text-right tabular-nums">{user.commentCount}</td>
      <td className="whitespace-nowrap px-3 py-2 text-ink-400">
        {user.lastSeenAt ? absoluteTime(user.lastSeenAt) : <span className="text-ink-400">—</span>}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-ink-400">{absoluteTime(user.createdAt)}</td>
      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{nullable(user.ip)}</td>
      <td className="px-3 py-2">{region || <span className="text-ink-400">—</span>}</td>
      <td className="max-w-[180px] truncate px-3 py-2" title={user.asn ?? undefined}>
        {nullable(user.asn)}
      </td>
      <td className="px-3 py-2">{nullable(user.device)}</td>
      <td className="px-3 py-2">{nullable(user.os)}</td>
      <td className="px-3 py-2">{nullable(user.browser)}</td>
      <td className="px-3 py-2">{nullable(user.model)}</td>
    </tr>
  )
}

// --- 共通 --------------------------------------------------------------------

function PanelMessage({
  children,
  tone,
}: {
  children: ReactNode
  tone?: 'error'
}) {
  return (
    <p className={'py-8 text-center text-sm ' + (tone === 'error' ? 'text-red-500' : 'text-ink-400')}>
      {children}
    </p>
  )
}

function LoadMore({
  query,
}: {
  query: {
    hasNextPage: boolean
    isFetchingNextPage: boolean
    fetchNextPage: () => void
  }
}) {
  if (!query.hasNextPage) return null
  return (
    <div className="mt-4 text-center">
      <button
        type="button"
        onClick={() => query.fetchNextPage()}
        disabled={query.isFetchingNextPage}
        className="rounded-full border border-ink-200 px-4 py-2 text-sm hover:bg-ink-100 disabled:opacity-50 dark:border-ink-600 dark:hover:bg-ink-800"
      >
        {query.isFetchingNextPage ? '読み込み中…' : 'さらに読み込む'}
      </button>
    </div>
  )
}
