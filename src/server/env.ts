import type { PublicUser } from '../shared/types'

/**
 * Hono のジェネリクス。ここに書いた Bindings / Variables が
 * 全ミドルウェア・全ハンドラの `c` に型として伝播する。
 * （Hono を評価するうえで一番効きを確認したい部分）
 */
export type Env = {
  Bindings: {
    DB: D1Database
    COOKIE_SECRET: string
  }
  Variables: {
    /** anonId ミドルウェアが必ずセットする */
    user: PublicUser
  }
}
