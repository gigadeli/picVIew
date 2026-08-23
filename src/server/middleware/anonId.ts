import { createMiddleware } from 'hono/factory'
import { getSignedCookie, setSignedCookie } from 'hono/cookie'
import {
  COOKIE_MAX_AGE,
  COOKIE_NAME,
  NAME_ADJECTIVES,
  NAME_ANIMALS,
  RATE_LIMIT_PER_IP,
} from '../../shared/constants'
import type { Env } from '../env'
import { misconfigured, tooManyRequests } from '../lib/errors'
import { extractClientInfo } from '../lib/clientInfo'
import { safeWaitUntil } from '../lib/waitUntil'
import {
  countRecentSignups,
  findUser,
  insertUser,
  shouldTouch,
  touchUser,
  type UserRecord,
} from '../db/users'

function randomDisplayName(): string {
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)]!
  return `${pick(NAME_ADJECTIVES)}${pick(NAME_ANIMALS)}`
}

function requireSecret(c: { env: { COOKIE_SECRET: string } }): string {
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
  return secret
}

/**
 * 署名付き Cookie で匿名ユーザーを「識別する」。**発行はしない。**
 *
 * 以前はここで新規ユーザーを作っていたが、それだと
 * `GET /api/me` を叩くだけで users 行が無制限に増え、
 * 1リクエスト = 1書き込みで D1 の無料枠（10万行/日）を使い切れてしまった。
 * 発行は書き込み系ルートの requireUser に任せ、読み取りは匿名のまま通す。
 */
export const anonId = createMiddleware<Env>(async (c, next) => {
  const secret = requireSecret(c)

  let user: UserRecord | null = null
  // 署名が壊れていれば false、無ければ undefined が返る
  const raw = await getSignedCookie(c, secret, COOKIE_NAME)
  if (typeof raw === 'string' && raw.length > 0) {
    user = await findUser(c.env.DB, raw)
  }

  const info = await extractClientInfo(c)
  c.set('client', info)

  if (user && shouldTouch(user, info)) {
    // レスポンスを待たせない。書き込みに失敗しても閲覧は続行できるべきなので、
    // ここで throw させず握りつぶす（safeWaitUntil が rejection を吸収する）。
    safeWaitUntil(c, touchUser(c.env.DB, user.id, info))

    // 有効期限を延長する（スライディング）。これが無いと、
    // 毎日使っていても初回発行から400日で ID を失う。
    await setSignedCookie(c, COOKIE_NAME, user.id, secret, cookieOptions(c))
  }

  // 追跡用の値は渡さない。ここに混ぜると DTO 経由で他人の IP が漏れる。
  c.set('user', user ? { id: user.id, displayName: user.displayName } : null)
  await next()
})

function cookieOptions(c: { req: { url: string } }) {
  return {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax',
    path: '/',
    maxAge: COOKIE_MAX_AGE,
  } as const
}

/**
 * 書き込み系ルートの直前に置き、必要になった時点で初めて匿名IDを発行する。
 * 同一 IP からの発行数には上限を設ける（Cookie を捨てるだけで
 * レート制限を無限に回避できてしまうため）。
 */
export const requireUser = createMiddleware<Env>(async (c, next) => {
  const existing = c.get('user')
  if (existing) {
    c.set('me', existing)
    await next()
    return
  }

  const secret = requireSecret(c)
  const info = c.get('client')

  if (info.ipHash) {
    const since = Date.now() - 60 * 60 * 1000
    const issued = await countRecentSignups(c.env.DB, info.ipHash, since)
    if (issued >= RATE_LIMIT_PER_IP.signup) {
      throw tooManyRequests(
        `同じ回線からの新規利用が多すぎます（1時間あたり${RATE_LIMIT_PER_IP.signup}件まで）。しばらく待ってから再試行してください`,
      )
    }
  }

  const created = { id: crypto.randomUUID(), displayName: randomDisplayName() }
  await insertUser(c.env.DB, created, info)
  await setSignedCookie(c, COOKIE_NAME, created.id, secret, cookieOptions(c))

  c.set('user', created)
  c.set('me', created)
  await next()
})
