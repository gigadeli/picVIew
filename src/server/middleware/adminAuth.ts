import type { Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import { getSignedCookie } from 'hono/cookie'
import { ADMIN_PASSWORD_MIN_LENGTH, COOKIE_ADMIN_NAME } from '../../shared/constants'
import type { Env } from '../env'
import { apiError, misconfigured } from '../lib/errors'
import { verifyAdminSession } from '../lib/admin'

/**
 * 管理機能に必要な設定を取り出す。
 *
 * 設定漏れは機密ではないので、何を設定すべきかを本文で伝える
 * （errors.ts の misconfigured と同じ方針）。
 * COOKIE_SECRET も見るのは、未設定だと署名検証が謎の 500 になり
 * 原因に辿り着けないため。
 */
export function adminConfig(c: { env: Env['Bindings'] }): { password: string; secret: string } {
  const secret = c.env.COOKIE_SECRET
  if (!secret) {
    throw misconfigured(
      'COOKIE_SECRET が未設定です。ローカルは .dev.vars に、' +
        '本番は `npx wrangler secret put COOKIE_SECRET` で設定してください。',
    )
  }

  const password = c.env.ADMIN_PASSWORD
  if (!password) {
    throw misconfigured(
      'ADMIN_PASSWORD が未設定です。ローカルは .dev.vars に、' +
        '本番は `npx wrangler secret put ADMIN_PASSWORD` で設定してください。',
    )
  }

  // 弱いパスワードはレート制限があっても現実的に破られる。
  // 単一のパスワードが全ユーザーの個人情報と全投稿の削除権限を守っている以上、
  // 短すぎる設定は「設定漏れ」として扱い、動かさない。
  if (password.length < ADMIN_PASSWORD_MIN_LENGTH) {
    throw misconfigured(
      `ADMIN_PASSWORD が短すぎます（${ADMIN_PASSWORD_MIN_LENGTH}文字以上にしてください）。`,
    )
  }

  return { password, secret }
}

/** Cookie を読んで、現在のパスワード・有効期限に照らして管理者かどうかを返す */
export async function isAdmin(c: Context<Env>): Promise<boolean> {
  const { password, secret } = adminConfig(c)
  const raw = await getSignedCookie(c, secret, COOKIE_ADMIN_NAME)
  return verifyAdminSession(raw, password, secret)
}

/**
 * 管理画面の API を保護する。
 *
 * **注意**: このミドルウェアは admin ルータの先頭で `use('*')` している。
 * 認証不要にしたいルート（login など）は明示的に除外すること。
 * 「登録順で守る」形にすると、後から上に足したルートが黙って公開されるため。
 */
export const requireAdmin = createMiddleware<Env>(async (c, next) => {
  if (!(await isAdmin(c))) {
    throw apiError(401, '管理者としてログインしてください')
  }
  await next()
})
