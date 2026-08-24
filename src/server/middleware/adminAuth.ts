import { createMiddleware } from 'hono/factory'
import { getSignedCookie } from 'hono/cookie'
import { COOKIE_ADMIN_NAME } from '../../shared/constants'
import type { Env } from '../env'
import { apiError, misconfigured } from '../lib/errors'
import { adminSessionToken } from '../lib/admin'

/**
 * 管理画面の API を保護する。
 *
 * 署名付き Cookie に載ったセッショントークンが、現在の ADMIN_PASSWORD から
 * 導出される値と一致したときだけ通す。パスワードを変更すると、既存トークンは
 * 導出結果が変わって自動的に弾かれる。
 */
export const requireAdmin = createMiddleware<Env>(async (c, next) => {
  const password = c.env.ADMIN_PASSWORD
  if (!password) {
    throw misconfigured(
      'ADMIN_PASSWORD が未設定です。ローカルは .dev.vars に、' +
        '本番は `npx wrangler secret put ADMIN_PASSWORD` で設定してください。',
    )
  }

  const raw = await getSignedCookie(c, c.env.COOKIE_SECRET, COOKIE_ADMIN_NAME)
  const expected = await adminSessionToken(password, c.env.COOKIE_SECRET)

  if (typeof raw !== 'string' || raw !== expected) {
    throw apiError(401, '管理者としてログインしてください')
  }

  await next()
})
