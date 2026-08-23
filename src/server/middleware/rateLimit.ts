import { createMiddleware } from 'hono/factory'
import { RATE_LIMIT, RATE_LIMIT_PER_IP } from '../../shared/constants'
import type { Env } from '../env'
import { tooManyRequests } from '../lib/errors'

type Kind = 'post' | 'comment' | 'reaction'

const TABLE: Record<Kind, { table: string; column: string; label: string }> = {
  post: { table: 'posts', column: 'author_id', label: '投稿' },
  comment: { table: 'comments', column: 'author_id', label: 'コメント' },
  reaction: { table: 'reactions', column: 'user_id', label: 'リアクション' },
}

/**
 * 直近1時間の作成件数による簡易レート制限。
 *
 * ユーザー単位だけでは意味がない。Cookie を捨てれば別人になれるので、
 * 実測で上限10件に対して14件通ってしまっていた。
 * そこで **同一 IP からの合計** も併せて数える。IP は users 行に
 * 記録済みなので、対象テーブルと users を結合して数えられる。
 *
 * 専用のカウンタストア（Durable Object や Rate Limiting binding）を
 * 使っていないため、削除済みレコードは制限に効かない。
 * 本番運用するなら Cloudflare の Rate Limiting binding に置き換えるべき。
 */
export function rateLimit(kind: Kind) {
  const perUser = RATE_LIMIT[kind]
  const perIp = RATE_LIMIT_PER_IP[kind]

  return createMiddleware<Env>(async (c, next) => {
    const { table, column, label } = TABLE[kind]
    const me = c.get('me')
    const ipHash = c.get('client').ipHash
    const since = Date.now() - 60 * 60 * 1000

    const statements = [
      c.env.DB.prepare(
        `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ? AND created_at > ?`,
      ).bind(me.id, since),
    ]

    if (ipHash) {
      statements.push(
        c.env.DB.prepare(
          `SELECT COUNT(*) AS n
             FROM ${table} t
             JOIN users u ON u.id = t.${column}
            WHERE u.last_ip_hash = ? AND t.created_at > ?`,
        ).bind(ipHash, since),
      )
    }

    const results = await c.env.DB.batch<{ n: number }>(statements)

    const byUser = results[0]?.results[0]?.n ?? 0
    if (byUser >= perUser) {
      throw tooManyRequests(`${label}は1時間あたり${perUser}件までです`)
    }

    const byIp = results[1]?.results[0]?.n ?? 0
    if (ipHash && byIp >= perIp) {
      throw tooManyRequests(
        `同じ回線からの${label}が多すぎます（1時間あたり${perIp}件まで）`,
      )
    }

    await next()
  })
}
