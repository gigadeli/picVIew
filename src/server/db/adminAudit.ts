import { ADMIN_LOGIN_WINDOW_MS } from '../../shared/constants'
import type { AdminAction, Paginated } from '../../shared/types'
import { decodeCursor, encodeCursor } from './posts'

/**
 * 管理ログインの試行記録と、管理操作の監査ログ。
 *
 * 専用のカウンタストア（Durable Object / Rate Limiting binding）を持たない構成なので、
 * middleware/rateLimit.ts と同じく D1 の行数で数える。
 */

// --- ログイン試行 -------------------------------------------------------------

export type LoginAttemptCounts = { byIp: number; global: number }

/** 直近ウィンドウ内の**失敗**回数を、IP単位と全体の両方で数える */
export async function countRecentLoginFailures(
  db: D1Database,
  ipHash: string | null,
  now = Date.now(),
): Promise<LoginAttemptCounts> {
  const since = now - ADMIN_LOGIN_WINDOW_MS

  const statements = [
    db
      .prepare('SELECT COUNT(*) AS n FROM admin_login_attempts WHERE ok = 0 AND created_at > ?')
      .bind(since),
  ]

  if (ipHash) {
    statements.push(
      db
        .prepare(
          'SELECT COUNT(*) AS n FROM admin_login_attempts WHERE ok = 0 AND ip_hash = ? AND created_at > ?',
        )
        .bind(ipHash, since),
    )
  }

  const results = await db.batch<{ n: number }>(statements)
  return {
    global: results[0]?.results[0]?.n ?? 0,
    // IP が取れない環境（ローカル等）では全体の上限だけが効く
    byIp: ipHash ? (results[1]?.results[0]?.n ?? 0) : 0,
  }
}

export async function recordLoginAttempt(
  db: D1Database,
  attempt: { id: string; ipHash: string | null; ok: boolean },
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO admin_login_attempts (id, ip_hash, ok, created_at) VALUES (?, ?, ?, ?)',
    )
    .bind(attempt.id, attempt.ipHash, attempt.ok ? 1 : 0, now)
    .run()
}

/**
 * ウィンドウを過ぎた試行記録を掃除する。
 *
 * **ログイン成功時にだけ**呼ぶこと。失敗のたびに DELETE を投げると、
 * 攻撃者が書き込み枠（無料プランで10万行/日）を消費できてしまう。
 */
export async function pruneLoginAttempts(db: D1Database, now = Date.now()): Promise<void> {
  await db
    .prepare('DELETE FROM admin_login_attempts WHERE created_at < ?')
    .bind(now - ADMIN_LOGIN_WINDOW_MS)
    .run()
}

// --- 監査ログ -----------------------------------------------------------------

type AdminActionRow = {
  id: string
  action: string
  target_type: string
  target_id: string
  actor_ip: string | null
  actor_ip_hash: string | null
  created_at: number
  snapshot: string | null
}

export async function recordAdminAction(
  db: D1Database,
  entry: {
    id: string
    action: string
    targetType: string
    targetId: string
    actorIp: string | null
    actorIpHash: string | null
    snapshot: unknown
  },
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO admin_actions
         (id, action, target_type, target_id, actor_ip, actor_ip_hash, created_at, snapshot)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      entry.id,
      entry.action,
      entry.targetType,
      entry.targetId,
      entry.actorIp,
      entry.actorIpHash,
      now,
      entry.snapshot === undefined ? null : JSON.stringify(entry.snapshot),
    )
    .run()
}

export async function listAdminActions(
  db: D1Database,
  opts: { cursor?: string | undefined; limit: number },
): Promise<Paginated<AdminAction>> {
  const cur = opts.cursor ? decodeCursor(opts.cursor) : null

  const stmt = cur
    ? db
        .prepare(
          `SELECT id, action, target_type, target_id, actor_ip, actor_ip_hash, created_at, snapshot
             FROM admin_actions
            WHERE (created_at < ? OR (created_at = ? AND id < ?))
            ORDER BY created_at DESC, id DESC
            LIMIT ?`,
        )
        .bind(cur.createdAt, cur.createdAt, cur.id, opts.limit + 1)
    : db
        .prepare(
          `SELECT id, action, target_type, target_id, actor_ip, actor_ip_hash, created_at, snapshot
             FROM admin_actions
            ORDER BY created_at DESC, id DESC
            LIMIT ?`,
        )
        .bind(opts.limit + 1)

  const { results } = await stmt.all<AdminActionRow>()

  const hasMore = results.length > opts.limit
  const page = hasMore ? results.slice(0, opts.limit) : results
  const last = page[page.length - 1]

  const items: AdminAction[] = page.map((r) => ({
    id: r.id,
    action: r.action,
    targetType: r.target_type,
    targetId: r.target_id,
    actorIp: r.actor_ip,
    actorIpHash: r.actor_ip_hash,
    createdAt: r.created_at,
    snapshot: r.snapshot,
  }))

  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : null,
  }
}
