import { createMiddleware } from 'hono/factory'
import { getSignedCookie, setSignedCookie } from 'hono/cookie'
import {
  COOKIE_MAX_AGE,
  COOKIE_NAME,
  NAME_ADJECTIVES,
  NAME_ANIMALS,
} from '../../shared/constants'
import type { Env } from '../env'
import { findUser, insertUser } from '../db/users'

function randomDisplayName(): string {
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)]!
  return `${pick(NAME_ADJECTIVES)}${pick(NAME_ANIMALS)}`
}

/**
 * 署名付き Cookie で匿名ユーザーを識別する。
 *
 * - Cookie が無い/壊れている/DBに存在しない → 新規ユーザーを発行して Cookie を再設定
 * - 署名しているので、Cookie を書き換えて他人になりすますことはできない
 * - c.set('user', ...) した値は Env['Variables'] の型定義により
 *   下流のハンドラで c.get('user') として型付きで取り出せる
 */
export const anonId = createMiddleware<Env>(async (c, next) => {
  const secret = c.env.COOKIE_SECRET
  if (!secret) {
    // 未設定のまま動かすと「毎回ログインし直したように見える」だけで
    // 原因が分かりにくいので、ここで明示的に落とす。
    throw new Error(
      'COOKIE_SECRET が未設定です。ローカルは .dev.vars に、' +
        '本番は `wrangler secret put COOKIE_SECRET` で設定してください。',
    )
  }

  let user = null

  // 署名が壊れていれば false、無ければ undefined が返る
  const raw = await getSignedCookie(c, secret, COOKIE_NAME)
  if (typeof raw === 'string' && raw.length > 0) {
    user = await findUser(c.env.DB, raw)
  }

  if (!user) {
    user = {
      id: crypto.randomUUID(),
      displayName: randomDisplayName(),
    }
    await insertUser(c.env.DB, user)
    await setSignedCookie(c, COOKIE_NAME, user.id, secret, {
      httpOnly: true,
      secure: new URL(c.req.url).protocol === 'https:',
      sameSite: 'Lax',
      path: '/',
      maxAge: COOKIE_MAX_AGE,
    })
  }

  c.set('user', user)
  await next()
})
