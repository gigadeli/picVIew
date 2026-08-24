import { Hono } from 'hono'
import { deleteCookie, setSignedCookie } from 'hono/cookie'
import {
  ADMIN_LOGIN_MAX_GLOBAL,
  ADMIN_LOGIN_MAX_PER_IP,
  ADMIN_LOGIN_WINDOW_MS,
  COOKIE_ADMIN_MAX_AGE,
  COOKIE_ADMIN_NAME,
} from '../../shared/constants'
import { adminFeedQuerySchema, adminLoginSchema, idParamSchema } from '../../shared/schema'
import type { Env } from '../env'
import { zValidator } from '../lib/validator'
import { apiError, notFound, tooManyRequests } from '../lib/errors'
import { issueAdminSession, timingSafeEqual } from '../lib/admin'
import { adminConfig, isAdmin, requireAdmin } from '../middleware/adminAuth'
import { newId } from '../lib/id'
import { getPostOwner, softDeletePost } from '../db/posts'
import { capturePostSnapshot, listAllPosts, listAllUsers } from '../db/admin'
import {
  countRecentLoginFailures,
  listAdminActions,
  pruneLoginAttempts,
  recordAdminAction,
  recordLoginAttempt,
} from '../db/adminAudit'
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

/**
 * 個人情報を含む応答をどこにも残さないためのヘッダ。
 * users 一覧は生 IP を含むので、ブラウザや中間キャッシュに保存させない。
 */
function noStore(c: { header: (name: string, value: string) => void }) {
  c.header('cache-control', 'no-store, private')
}

/**
 * 認可は **ルートごとに明示的に** requireAdmin を書く。
 * `use('*')` を途中に挟む形にすると、その行より上に追加したルートが
 * 黙って公開されてしまうため（登録順に依存した認可にしない）。
 */
export const admin = new Hono<Env>()
  // --- 認証（ログイン不要）----------------------------------------------------
  //
  // ログイン状態を返す。requireAdmin と違い 401 を投げず真偽を 200 で返す。
  // 設定漏れ（未設定・短すぎる ADMIN_PASSWORD）は 503 のまま伝える。
  // ここで握りつぶすと、運用者が原因を知る手段が無くなる。
  .get('/session', async (c) => {
    noStore(c)
    return c.json({ authenticated: await isAdmin(c) })
  })

  .post('/login', zValidator('json', adminLoginSchema), async (c) => {
    noStore(c)
    const { password, secret } = adminConfig(c)
    const ipHash = c.get('client').ipHash

    // 1) 先に試行回数を見る。上限に達していたら**記録せずに**弾く。
    //    失敗のたびに INSERT すると、攻撃者が D1 の書き込み枠を消費できてしまう。
    //    この早期 return が、書き込み量の上限も兼ねている。
    const failures = await countRecentLoginFailures(c.env.DB, ipHash)
    const minutes = Math.round(ADMIN_LOGIN_WINDOW_MS / 60000)

    if (ipHash && failures.byIp >= ADMIN_LOGIN_MAX_PER_IP) {
      throw tooManyRequests(
        `ログインの失敗が続いています。${minutes}分ほど待ってから再試行してください`,
      )
    }
    if (failures.global >= ADMIN_LOGIN_MAX_GLOBAL) {
      // IP を変えながらの総当たりに対するフェイルクローズ。
      // 正規の管理者も一時的に待たされるが、無制限に推測され続けるより害が小さい。
      throw tooManyRequests(
        `ログイン試行が集中しています。${minutes}分ほど待ってから再試行してください`,
      )
    }

    // 2) 定数時間で照合する
    const { password: input } = c.req.valid('json')
    const ok = await timingSafeEqual(input, password, secret)

    await recordLoginAttempt(c.env.DB, { id: newId('a'), ipHash, ok })

    if (!ok) throw apiError(401, 'パスワードが違います')

    // 3) 成功したときだけ古い記録を掃除する（失敗時に DELETE を投げない）
    safeWaitUntil(c, pruneLoginAttempts(c.env.DB))

    const value = await issueAdminSession(password, secret)
    await setSignedCookie(c, COOKIE_ADMIN_NAME, value, secret, adminCookieOptions(c))
    return c.json({ ok: true as const })
  })

  .post('/logout', (c) => {
    noStore(c)
    deleteCookie(c, COOKIE_ADMIN_NAME, { path: '/' })
    return c.json({ ok: true as const })
  })

  // --- 投稿 -------------------------------------------------------------------

  // すべての投稿（削除済みも含む）を新しい順に
  .get('/posts', requireAdmin, zValidator('query', adminFeedQuerySchema), async (c) => {
    noStore(c)
    const { cursor, limit } = c.req.valid('query')
    return c.json(await listAllPosts(c.env.DB, { cursor, limit }))
  })

  // 任意の投稿を削除（所有者チェックなし）。実体も物理削除する
  .delete('/posts/:id', requireAdmin, zValidator('param', idParamSchema), async (c) => {
    noStore(c)
    const { id } = c.req.valid('param')
    // getPostOwner は未削除の投稿だけ返す。null は「存在しない or 既に削除済み」
    if (!(await getPostOwner(c.env.DB, id))) {
      throw notFound('投稿が見つからない、または既に削除済みです')
    }

    // 削除は画像BLOB・コメント・リアクションを物理削除するため、
    // 消える前の内容を監査ログに残す。**記録してから消す**こと。
    // 逆順にすると、記録に失敗したときに証跡なしで消えてしまう。
    const snapshot = await capturePostSnapshot(c.env.DB, id)
    const client = c.get('client')
    await recordAdminAction(c.env.DB, {
      id: newId('al'),
      action: 'delete_post',
      targetType: 'post',
      targetId: id,
      actorIp: client.ip,
      actorIpHash: client.ipHash,
      snapshot,
    })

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

  // --- ユーザー ---------------------------------------------------------------

  // 全ユーザーの情報（接続元・端末など個人情報を含む）を新しい順に
  .get('/users', requireAdmin, zValidator('query', adminFeedQuerySchema), async (c) => {
    noStore(c)
    const { cursor, limit } = c.req.valid('query')
    return c.json(await listAllUsers(c.env.DB, { cursor, limit }))
  })

  // --- 監査ログ ---------------------------------------------------------------

  .get('/actions', requireAdmin, zValidator('query', adminFeedQuerySchema), async (c) => {
    noStore(c)
    const { cursor, limit } = c.req.valid('query')
    return c.json(await listAdminActions(c.env.DB, { cursor, limit }))
  })
