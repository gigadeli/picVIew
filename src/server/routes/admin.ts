import { Hono } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { COOKIE_ADMIN_MAX_AGE, COOKIE_ADMIN_NAME } from '../../shared/constants'
import { adminFeedQuerySchema, adminLoginSchema, idParamSchema } from '../../shared/schema'
import type { Env } from '../env'
import { zValidator } from '../lib/validator'
import { apiError, misconfigured, notFound } from '../lib/errors'
import { adminSessionToken, timingSafeEqual } from '../lib/admin'
import { requireAdmin } from '../middleware/adminAuth'
import { getPostOwner, softDeletePost } from '../db/posts'
import { listAllPosts, listAllUsers } from '../db/admin'
import { imageCacheKey } from './images'
import { safeWaitUntil } from '../lib/waitUntil'

function adminCookieOptions(c: { req: { url: string } }) {
  return {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax',
    path: '/',
    maxAge: COOKIE_ADMIN_MAX_AGE,
  } as const
}

export const admin = new Hono<Env>()
  // --- 認証（ここまではログイン不要）----------------------------------------
  //
  // ログイン状態を返す。クライアントは初期表示でこれを叩き、
  // 未ログインならログインフォームを、ログイン済みなら管理 UI を出す。
  // requireAdmin と違い 401 を投げず、真偽を 200 で返すだけ。
  .get('/session', async (c) => {
    const password = c.env.ADMIN_PASSWORD
    if (!password) return c.json({ authenticated: false })

    const raw = await getSignedCookie(c, c.env.COOKIE_SECRET, COOKIE_ADMIN_NAME)
    const expected = await adminSessionToken(password, c.env.COOKIE_SECRET)
    return c.json({ authenticated: typeof raw === 'string' && raw === expected })
  })

  .post('/login', zValidator('json', adminLoginSchema), async (c) => {
    const password = c.env.ADMIN_PASSWORD
    if (!password) {
      throw misconfigured(
        'ADMIN_PASSWORD が未設定です。ローカルは .dev.vars に、' +
          '本番は `npx wrangler secret put ADMIN_PASSWORD` で設定してください。',
      )
    }

    const { password: input } = c.req.valid('json')
    if (!timingSafeEqual(input, password)) {
      throw apiError(401, 'パスワードが違います')
    }

    const token = await adminSessionToken(password, c.env.COOKIE_SECRET)
    await setSignedCookie(c, COOKIE_ADMIN_NAME, token, c.env.COOKIE_SECRET, adminCookieOptions(c))
    return c.json({ ok: true as const })
  })

  .post('/logout', (c) => {
    deleteCookie(c, COOKIE_ADMIN_NAME, { path: '/' })
    return c.json({ ok: true as const })
  })

  // --- ここから下は管理者のみ ------------------------------------------------
  .use('*', requireAdmin)

  // すべての投稿（削除済みも含む）を新しい順に
  .get('/posts', zValidator('query', adminFeedQuerySchema), async (c) => {
    const { cursor, limit } = c.req.valid('query')
    const page = await listAllPosts(c.env.DB, { cursor, limit })
    return c.json(page)
  })

  // 任意の投稿を削除（所有者チェックなし）。実体も物理削除する
  .delete('/posts/:id', zValidator('param', idParamSchema), async (c) => {
    const { id } = c.req.valid('param')
    // getPostOwner は未削除の投稿だけ返す。null は「存在しない or 既に削除済み」
    if (!(await getPostOwner(c.env.DB, id))) {
      throw notFound('投稿が見つからない、または既に削除済みです')
    }

    const removedImageIds = await softDeletePost(c.env.DB, id)

    // 通常の削除と同じくエッジキャッシュも掃除する（このコロの分だけ効く）
    const origin = new URL(c.req.url).origin
    safeWaitUntil(
      c,
      Promise.allSettled(
        removedImageIds.map((imageId) => caches.default.delete(imageCacheKey(origin, imageId))),
      ),
    )

    return c.json({ ok: true as const })
  })

  // 全ユーザーの情報（接続元・端末など個人情報を含む）を新しい順に
  .get('/users', zValidator('query', adminFeedQuerySchema), async (c) => {
    const { cursor, limit } = c.req.valid('query')
    const page = await listAllUsers(c.env.DB, { cursor, limit })
    return c.json(page)
  })
