import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { ApiError } from '../../shared/types'

/**
 * 例外を投げるだけでよいように、レスポンス本文を JSON に固定したヘルパ。
 * app.onError() 側でも ApiError 形にそろえる。
 */
export function apiError(
  status: ContentfulStatusCode,
  message: string,
  fields?: Record<string, string[]>,
): HTTPException {
  const body: ApiError = { error: fields ? { message, fields } : { message } }
  return new HTTPException(status, {
    res: Response.json(body, { status }),
  })
}

export const badRequest = (m: string, f?: Record<string, string[]>) => apiError(400, m, f)
export const forbidden = (m = 'この操作を行う権限がありません') => apiError(403, m)
export const notFound = (m = '見つかりませんでした') => apiError(404, m)
export const tooManyRequests = (m = 'リクエストが多すぎます。しばらく待ってから再試行してください') =>
  apiError(429, m)

/**
 * 設定漏れ（シークレット未登録・マイグレーション未実行など）。
 *
 * 通常のサーバエラーは内部情報を伏せるべきだが、これらは「何を設定し忘れたか」
 * であって機密ではない。デプロイ直後に原因不明の 500 と睨み合うより、
 * 原因を本文に出したほうがはるかに早く直せる。
 */
export const misconfigured = (m: string) => apiError(503, m)
export const payloadTooLarge = (m: string) => apiError(413, m)
