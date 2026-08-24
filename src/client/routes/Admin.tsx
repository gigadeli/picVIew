import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { ApiRequestError } from '../api'
import { absoluteTime } from '../lib/format'
import type { AdminAction, AdminPostSummary, AdminUser } from '../../shared/types'
import {
  useAdminActions,
  useAdminDeletePost,
  useAdminLogin,
  useAdminLogout,
  useAdminPosts,
  useAdminSession,
  useAdminUsers,
} from '../lib/adminQueries'

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiRequestError ? err.message : fallback
}

export default function Admin() {
  const { data, isLoading, error } = useAdminSession()

  return (
    <div className="min-h-full bg-ink-900 text-ink-100">
      <div className="mx-auto max-w-6xl px-4 py-6">
        {isLoading ? (
          <p className="text-sm text-ink-400">読み込み中…</p>
        ) : error ? (
          // 設定漏れ（ADMIN_PASSWORD 未設定・短すぎる等）はここに本文がそのまま出る
          <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
            {errorMessage(error, '読み込みに失敗しました')}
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
      <p className="mb-6 text-sm text-ink-400">管理者パスワードを入力してください。</p>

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
          className="w-full rounded-lg border border-ink-800 bg-ink-800/40 px-3 py-2 text-sm outline-none focus:border-accent"
        />

        {login.error && (
          <p className="text-sm text-red-400">
            {errorMessage(login.error, 'ログインに失敗しました')}
          </p>
        )}

        <button
          type="submit"
          disabled={login.isPending || !password}
          className="w-full rounded-md bg-accent px-3 py-2 text-sm font-semibold text-white transition hover:bg-accent-strong disabled:opacity-50"
        >
          {login.isPending ? 'ログイン中…' : 'ログイン'}
        </button>
      </form>

      <Link to="/" className="mt-6 inline-block text-sm text-ink-400 hover:text-ink-100">
        ← サイトに戻る
      </Link>
    </div>
  )
}

// --- ダッシュボード ----------------------------------------------------------

type Tab = 'posts' | 'users' | 'actions'

function Dashboard() {
  const logout = useAdminLogout()
  const [tab, setTab] = useState<Tab>('posts')

  return (
    <div>
      <header className="mb-6 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">
          管理画面
          <span className="ml-2 rounded bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">
            admin
          </span>
        </h1>
        <div className="ml-auto flex items-center gap-3">
          <Link to="/" className="text-sm text-ink-400 hover:text-ink-100">
            サイトを見る
          </Link>
          <button
            type="button"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
            className="rounded-md border border-ink-800 px-3 py-1.5 text-sm transition hover:bg-ink-800 disabled:opacity-50"
          >
            ログアウト
          </button>
        </div>
      </header>

      <div className="mb-4 flex gap-2 border-b border-ink-800">
        <TabButton active={tab === 'posts'} onClick={() => setTab('posts')}>
          投稿
        </TabButton>
        <TabButton active={tab === 'users'} onClick={() => setTab('users')}>
          ユーザー
        </TabButton>
        <TabButton active={tab === 'actions'} onClick={() => setTab('actions')}>
          監査ログ
        </TabButton>
      </div>

      {tab === 'posts' && <PostsPanel />}
      {tab === 'users' && <UsersPanel />}
      {tab === 'actions' && <ActionsPanel />}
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
          ? 'border-accent text-ink-100'
          : 'border-transparent text-ink-400 hover:text-ink-100')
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
  const [target, setTarget] = useState<AdminPostSummary | null>(null)
  const posts = query.data?.pages.flatMap((p) => p.items) ?? []

  if (query.isLoading) return <PanelMessage>読み込み中…</PanelMessage>
  if (query.error) {
    return <PanelMessage tone="error">{errorMessage(query.error, '読み込みに失敗しました')}</PanelMessage>
  }
  if (posts.length === 0) return <PanelMessage>投稿はまだありません。</PanelMessage>

  return (
    <div>
      {/* 削除の失敗（セッション切れ・既に削除済みなど）を必ず見せる */}
      {del.error && (
        <p className="mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-400">
          削除に失敗しました: {errorMessage(del.error, '不明なエラー')}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-ink-800">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-ink-800/60 text-xs uppercase text-ink-400">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">サムネイル</th>
              <th scope="col" className="px-3 py-2 font-medium">キャプション</th>
              <th scope="col" className="px-3 py-2 font-medium">投稿者</th>
              <th scope="col" className="px-3 py-2 font-medium">投稿日時</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">画像</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">コメント</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">リアクション</th>
              <th scope="col" className="px-3 py-2 font-medium">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-800">
            {posts.map((post) => (
              <PostRow
                key={post.id}
                post={post}
                // 削除中に無効化するのは対象の行だけ。
                // isPending を全行に配ると、1件削除する間すべての行が押せなくなる
                deleting={del.isPending && del.variables === post.id}
                onDelete={() => setTarget(post)}
              />
            ))}
          </tbody>
        </table>
      </div>

      <LoadMore query={query} />

      {target && (
        <ConfirmDialog
          post={target}
          pending={del.isPending}
          onCancel={() => setTarget(null)}
          onConfirm={() => del.mutate(target.id, { onSettled: () => setTarget(null) })}
        />
      )}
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
  const label = post.caption ? `「${post.caption.slice(0, 20)}」` : `ID ${post.id}`

  return (
    <tr className={isDeleted ? 'opacity-50' : undefined}>
      <td className="px-3 py-2">
        {post.thumbUrl ? (
          <Link to={`/post/${post.id}`}>
            <img src={post.thumbUrl} alt="" className="h-12 w-12 rounded object-cover" loading="lazy" />
          </Link>
        ) : (
          <div className="flex h-12 w-12 items-center justify-center rounded bg-ink-800 text-[10px] text-ink-400">
            なし
          </div>
        )}
      </td>
      <td className="max-w-[240px] px-3 py-2">
        <div className="truncate" title={post.caption}>
          {post.caption || <span className="text-ink-400">（無題）</span>}
        </div>
        {isDeleted && (
          <span className="mt-1 inline-block rounded bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-400">
            削除済み {absoluteTime(post.deletedAt!)}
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
            onClick={onDelete}
            // 行ごとに違う名前を与える。全部「削除」だと読み上げで区別できない
            aria-label={`${label} の投稿を削除`}
            className="rounded border border-red-500/40 px-2 py-1 text-xs font-medium text-red-400 transition hover:bg-red-500/10 disabled:opacity-50"
          >
            {deleting ? '削除中…' : '削除'}
          </button>
        )}
      </td>
    </tr>
  )
}

function ConfirmDialog({
  post,
  pending,
  onCancel,
  onConfirm,
}: {
  post: AdminPostSummary
  pending: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-xl border border-ink-800 bg-ink-900 p-5" role="dialog" aria-modal="true">
        <h2 className="text-sm font-semibold">この投稿を削除しますか？</h2>
        <p className="mt-2 text-sm text-ink-400">
          {post.caption ? `「${post.caption.slice(0, 40)}」` : '（無題）'} ／{' '}
          {post.author.displayName}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-ink-400">
          画像 {post.imageCount}件・コメント {post.commentCount}件・リアクション{' '}
          {post.reactionCount}件が物理削除されます。削除前の内容は監査ログに記録されます。
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-ink-800 px-4 py-1.5 text-sm transition hover:bg-ink-800"
          >
            やめる
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={pending}
            className="rounded-md bg-red-600 px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-red-500 disabled:opacity-50"
          >
            {pending ? '削除中…' : '削除する'}
          </button>
        </div>
      </div>
    </div>
  )
}

// --- ユーザーパネル ----------------------------------------------------------

function UsersPanel() {
  const query = useAdminUsers()
  const users = query.data?.pages.flatMap((p) => p.items) ?? []

  if (query.isLoading) return <PanelMessage>読み込み中…</PanelMessage>
  if (query.error) {
    return <PanelMessage tone="error">{errorMessage(query.error, '読み込みに失敗しました')}</PanelMessage>
  }
  if (users.length === 0) return <PanelMessage>ユーザーはまだいません。</PanelMessage>

  return (
    <div>
      <p className="mb-3 text-xs text-ink-400">
        IP アドレスや接続元など個人情報を含みます。取り扱いに注意してください。
      </p>

      <div className="overflow-x-auto rounded-lg border border-ink-800">
        <table className="w-full min-w-[1500px] text-left text-sm">
          <thead className="bg-ink-800/60 text-xs uppercase text-ink-400">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">表示名 / ID</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">投稿</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">コメント</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">更新回数</th>
              <th scope="col" className="px-3 py-2 font-medium">最終アクセス</th>
              <th scope="col" className="px-3 py-2 font-medium">登録日時</th>
              <th scope="col" className="px-3 py-2 font-medium">IP</th>
              <th scope="col" className="px-3 py-2 font-medium">IPハッシュ</th>
              <th scope="col" className="px-3 py-2 font-medium">地域</th>
              <th scope="col" className="px-3 py-2 font-medium">タイムゾーン</th>
              <th scope="col" className="px-3 py-2 font-medium">回線 (ASN)</th>
              <th scope="col" className="px-3 py-2 font-medium">端末</th>
              <th scope="col" className="px-3 py-2 font-medium">OS</th>
              <th scope="col" className="px-3 py-2 font-medium">ブラウザ</th>
              <th scope="col" className="px-3 py-2 font-medium">機種</th>
              <th scope="col" className="px-3 py-2 font-medium">User-Agent</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-800">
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

function Nullable({ value }: { value: string | null }) {
  if (value === null) return <span className="text-ink-400">—</span>
  return <>{value}</>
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
      <td className="px-3 py-2 text-right tabular-nums">{user.touchCount}</td>
      <td className="whitespace-nowrap px-3 py-2 text-ink-400">
        {user.lastSeenAt ? absoluteTime(user.lastSeenAt) : <span className="text-ink-400">—</span>}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-ink-400">{absoluteTime(user.createdAt)}</td>
      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
        <Nullable value={user.ip} />
      </td>
      <td className="whitespace-nowrap px-3 py-2 font-mono text-[10px] text-ink-400">
        <Nullable value={user.ipHash} />
      </td>
      <td className="px-3 py-2">{region || <span className="text-ink-400">—</span>}</td>
      <td className="whitespace-nowrap px-3 py-2">
        <Nullable value={user.timezone} />
      </td>
      <td className="max-w-[180px] truncate px-3 py-2" title={user.asn ?? undefined}>
        <Nullable value={user.asn} />
      </td>
      <td className="px-3 py-2">
        <Nullable value={user.device} />
      </td>
      <td className="px-3 py-2">
        <Nullable value={user.os} />
      </td>
      <td className="px-3 py-2">
        <Nullable value={user.browser} />
      </td>
      <td className="px-3 py-2">
        <Nullable value={user.model} />
      </td>
      {/* UA は最大512字。全文は title で読めるようにして、表では省略する */}
      <td className="max-w-[220px] truncate px-3 py-2 font-mono text-[10px] text-ink-400" title={user.ua ?? undefined}>
        <Nullable value={user.ua} />
      </td>
    </tr>
  )
}

// --- 監査ログパネル ----------------------------------------------------------

const ACTION_LABEL: Record<string, string> = {
  delete_post: '投稿を削除',
}

function ActionsPanel() {
  const query = useAdminActions()
  const items = query.data?.pages.flatMap((p) => p.items) ?? []

  if (query.isLoading) return <PanelMessage>読み込み中…</PanelMessage>
  if (query.error) {
    return <PanelMessage tone="error">{errorMessage(query.error, '読み込みに失敗しました')}</PanelMessage>
  }
  if (items.length === 0) return <PanelMessage>管理操作の記録はまだありません。</PanelMessage>

  return (
    <div>
      <p className="mb-3 text-xs text-ink-400">
        管理者による操作の記録です。削除された投稿の内容もここに残ります。
      </p>

      <ul className="space-y-2">
        {items.map((entry) => (
          <ActionRow key={entry.id} entry={entry} />
        ))}
      </ul>

      <LoadMore query={query} />
    </div>
  )
}

function ActionRow({ entry }: { entry: AdminAction }) {
  const [open, setOpen] = useState(false)

  return (
    <li className="rounded-lg border border-ink-800 bg-ink-800/30 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded bg-red-500/10 px-1.5 py-0.5 text-xs font-medium text-red-400">
          {ACTION_LABEL[entry.action] ?? entry.action}
        </span>
        <span className="font-mono text-xs text-ink-400">{entry.targetId}</span>
        <span className="text-xs text-ink-400">{absoluteTime(entry.createdAt)}</span>
        {entry.actorIp && (
          <span className="font-mono text-[10px] text-ink-400" title="実行者の接続元IP">
            from {entry.actorIp}
          </span>
        )}
        {entry.snapshot && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="ml-auto rounded border border-ink-800 px-2 py-0.5 text-xs text-ink-400 transition hover:bg-ink-800 hover:text-ink-100"
          >
            {open ? '内容を隠す' : '削除時の内容'}
          </button>
        )}
      </div>

      {open && entry.snapshot && (
        <pre className="mt-2 max-h-80 overflow-auto rounded bg-ink-900 p-3 text-[11px] leading-relaxed text-ink-400">
          {formatSnapshot(entry.snapshot)}
        </pre>
      )}
    </li>
  )
}

/** snapshot は JSON 文字列。整形して読めるようにする（壊れていても落とさない） */
function formatSnapshot(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

// --- 共通 --------------------------------------------------------------------

function PanelMessage({ children, tone }: { children: ReactNode; tone?: 'error' }) {
  return (
    <p className={'py-8 text-center text-sm ' + (tone === 'error' ? 'text-red-400' : 'text-ink-400')}>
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
        className="rounded-md border border-ink-800 px-4 py-2 text-sm transition hover:bg-ink-800 disabled:opacity-50"
      >
        {query.isFetchingNextPage ? '読み込み中…' : 'さらに読み込む'}
      </button>
    </div>
  )
}
