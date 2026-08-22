import { Hono } from 'hono'
import { logger } from 'hono/logger'
import { secureHeaders } from 'hono/secure-headers'
import { HTTPException } from 'hono/http-exception'
import type { Env } from './env'
import { anonId } from './middleware/anonId'
import { me } from './routes/me'
import { posts } from './routes/posts'
import { comments } from './routes/comments'
import { images } from './routes/images'
import type { ApiError } from '../shared/types'

const app = new Hono<Env>()

app.use('*', logger())
app.use('*', secureHeaders())

// 画像配信は匿名ID発行の対象外（Cookie も DB 書き込みも不要なため）
app.route('/img', images)

// /api/* は必ず匿名ユーザーを確定させてからハンドラへ入る
app.use('/api/*', anonId)

/**
 * RPC の型はチェーンで積み上がる。
 * `app.route(...); app.route(...)` と文を分けると型が落ちるので必ず繋げる。
 */
const routes = app
  .route('/api/me', me)
  .route('/api/posts', posts)
  .route('/api/comments', comments)

app.notFound((c) => {
  const body: ApiError = { error: { message: 'エンドポイントが見つかりません' } }
  return c.json(body, 404)
})

app.onError((err, c) => {
  // errors.ts のヘルパは res を持たせているので、それをそのまま返す
  if (err instanceof HTTPException) {
    const res = err.getResponse()
    if (res.headers.get('content-type')?.includes('application/json')) return res
    const body: ApiError = { error: { message: err.message } }
    return c.json(body, err.status)
  }

  console.error('unhandled error', err)

  // 「デプロイ直後に /api/* が全部 500」の典型原因は設定漏れ。
  // 何を設定し忘れたかは機密ではないので、本文で伝えて調査を短縮する。
  const message = err instanceof Error ? err.message : String(err)
  if (/no such table|D1_ERROR.*no such table/i.test(message)) {
    const body: ApiError = {
      error: {
        message:
          'D1 にテーブルがありません。`npx wrangler d1 migrations apply DB --remote` を実行してください。',
      },
    }
    return c.json(body, 503)
  }

  const body: ApiError = { error: { message: 'サーバーエラーが発生しました' } }
  return c.json(body, 500)
})

/** クライアントが `hc<AppType>()` で読み込む型 */
export type AppType = typeof routes

export default app
