import { createMiddleware } from 'hono/factory'
import type { Env } from '../env'
import { tooManyRequests } from '../lib/errors'

type Kind = 'post' | 'comment'

const TABLE: Record<Kind, { table: string; column: string }> = {
  post: { table: 'posts', column: 'author_id' },
  comment: { table: 'comments', column: 'author_id' },
}

/**
 * 直近1時間の作成件数を数えるだけの簡易レート制限。
 *
 * 専用のカウンタストア（KV / Durable Object / Rate Limiting binding）を使わず
 * 既存テーブルを数えているので、削除済みレコードは制限に効かない。
 * テスト用途には十分だが、本番なら Cloudflare の Rate Limiting binding を使う。
 */
export function rateLimit(kind: Kind, perHour: number) {
  return createMiddleware<Env>(async (c, next) => {
    const { table, column } = TABLE[kind]
    const since = Date.now() - 60 * 60 * 1000
    const row = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ? AND created_at > ?`,
    )
      .bind(c.get('user').id, since)
      .first<{ n: number }>()

    if ((row?.n ?? 0) >= perHour) {
      throw tooManyRequests(`1時間あたり${perHour}件までです。しばらく待ってから再試行してください`)
    }
    await next()
  })
}
