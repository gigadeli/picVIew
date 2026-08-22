import { createMiddleware } from 'hono/factory'
import { getSignedCookie, setSignedCookie } from 'hono/cookie'
import {
  COOKIE_MAX_AGE,
  COOKIE_NAME,
  NAME_ADJECTIVES,
  NAME_ANIMALS,
} from '../../shared/constants'
import type { Env } from '../env'
import { misconfigured } from '../lib/errors'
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
    // 汎用の 500 にすると「/api/* だけ全部 500」という症状しか見えず、
    // wrangler tail を張らないと原因に辿り着けない。設定漏れは機密ではないので
    // 本文で何をすべきか伝える。
    throw misconfigured(
      'COOKIE_SECRET が未設定です。ローカルは .dev.vars に、' +
        '本番は `npx wrangler secret put COOKIE_SECRET` で設定してください' +
        '（Worker 名を変更した場合は、変更後の Worker に対して登録し直す必要があります）。',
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
