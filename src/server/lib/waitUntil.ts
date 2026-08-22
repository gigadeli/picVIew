import type { Context } from 'hono'
import type { Env } from '../env'

/**
 * c.executionCtx は ExecutionContext が無い場合に「例外を投げる」getter なので、
 * `c.executionCtx?.waitUntil(...)` では守れない。
 * （app.request() で直接叩くテストなどで実際に踏む）
 */
export function safeWaitUntil(c: Context<Env>, promise: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(promise)
  } catch {
    // ExecutionContext が無い環境では単に投げっぱなしにする。
    // 未処理の rejection にならないよう握りつぶしておく。
    void promise.catch(() => {})
  }
}
