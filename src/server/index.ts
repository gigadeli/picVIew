import { Hono } from 'hono'
import { logger } from 'hono/logger'
import { secureHeaders } from 'hono/secure-headers'
import { HTTPException } from 'hono/http-exception'
import type { Env } from './env'
import { anonId } from './middleware/anonId'
import { clientHintHeaders } from './lib/clientInfo'
import { me } from './routes/me'
import { posts } from './routes/posts'
import { comments } from './routes/comments'
import { images } from './routes/images'
import { admin } from './routes/admin'
import type { ApiError } from '../shared/types'

const app = new Hono<Env>()

app.use('*', logger())
app.use('*', secureHeaders())

// 画像配信は匿名ID解決の対象外（Cookie も users の読み書きも不要なため）
app.route('/img', images)

// /api/* は Cookie から既存ユーザーを解決する（無ければ null のまま通す）
app.use('/api/*', anonId)

/**
 * RPC の型はチェーンで積み上がる。
 * `app.route(...); app.route(...)` と文を分けると型が落ちるので必ず繋げる。
 */
const routes = app
  .route('/api/me', me)
  .route('/api/posts', posts)
  .route('/api/comments', comments)
  .route('/api/admin', admin)

/**
 * 静的資産を Worker 経由で返す。
 *
 * わざわざ経由させるのは **Accept-CH を付けるため**。Chromium は
 * Accept-CH をトップレベルのナビゲーション応答でしか解釈しないので
 * （"We only parse and persist Client Hints for the top-level document."）、
 * /api/* の JSON 応答に付けても永久に無視される。
 * index.html を返すこの経路に付けて初めて、機種名（sec-ch-ua-model）と
 * 正確な platform-version が次のリクエストから届くようになる。
 */
async function serveAsset(c: { env: Env['Bindings']; req: { raw: Request } }): Promise<Response> {
  const res = await c.env.ASSETS.fetch(c.req.raw)

  // HTML（＝ナビゲーション応答）にだけ付ける。画像や JS に付けても意味がない
  if (!res.headers.get('content-type')?.includes('text/html')) return res

  const headers = new Headers(res.headers)
  for (const [k, v] of Object.entries(clientHintHeaders())) headers.set(k, v)
  return new Response(res.body, { status: res.status, headers })
}

app.notFound(async (c) => {
  // /api/* と /img/* のみ JSON で 404。それ以外は静的資産（SPA フォールバック含む）
  const path = new URL(c.req.url).pathname
  if (path.startsWith('/api/') || path.startsWith('/img/')) {
    const body: ApiError = { error: { message: 'エンドポイントが見つかりません' } }
    return c.json(body, 404)
  }
  return serveAsset(c)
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
  if (/no such table|no such column/i.test(message)) {
    const body: ApiError = {
      error: {
        message:
          'D1 のスキーマが最新ではありません。`npm run db:migrate:remote` を実行してください。',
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
