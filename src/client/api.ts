import { hc } from 'hono/client'
// 型としてのみ import する。値を import すると Worker のコードが
// クライアントバンドルに混入してしまう。
import type { AppType } from '../server'

/**
 * Hono RPC クライアント。
 * サーバのルート定義から、パス・クエリ・ボディ・レスポンスの型が全部降ってくる。
 * 単一 Worker 構成なのでベースURLは同一オリジンでよい。
 */
export const client = hc<AppType>('/')
export const api = client.api

export class ApiRequestError extends Error {
  readonly status: number
  readonly fields: Record<string, string[]> | undefined

  constructor(message: string, status: number, fields?: Record<string, string[]>) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.fields = fields
  }
}

type MaybeApiError = {
  error?: { message?: string; fields?: Record<string, string[]> }
}

/**
 * 失敗レスポンスを ApiRequestError に変換する。
 *
 * 引数を Response ではなく構造型にしているのは、hc の `ClientResponse` が
 * Response そのものではないため（webSocket / cf を持たない）。
 * 呼び出し側は `if (!res.ok) throw await toError(res)` の形で使う。
 * この `res.ok` は hc 側でステータスに応じて true/false リテラルに
 * 型付けされているので、ここを通した後は成功レスポンスに絞り込まれる。
 */
export async function toError(res: {
  status: number
  json: () => Promise<unknown>
}): Promise<ApiRequestError> {
  let body: MaybeApiError = {}
  try {
    body = (await res.json()) as MaybeApiError
  } catch {
    /* JSON でないレスポンス（502 等）は無視 */
  }
  return new ApiRequestError(
    body.error?.message ?? `リクエストに失敗しました (${res.status})`,
    res.status,
    body.error?.fields,
  )
}
