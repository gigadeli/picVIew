import type { PublicUser } from '../shared/types'

/**
 * Hono のジェネリクス。ここに書いた Bindings / Variables が
 * 全ミドルウェア・全ハンドラの `c` に型として伝播する。
 */
export type Env = {
  Bindings: {
    DB: D1Database
    /** dist/client の静的資産。index.html に Accept-CH を足すため Worker から引く */
    ASSETS: Fetcher
    COOKIE_SECRET: string
    /**
     * 管理画面のログインパスワード。
     * COOKIE_SECRET と同様に vars ではなく secret / .dev.vars で設定する。
     * 未設定なら管理画面は 503 を返して機能しない（誤って無認証で公開しない）。
     */
    ADMIN_PASSWORD: string
  }
  Variables: {
    /**
     * 既存の匿名ユーザー。Cookie が無ければ null。
     * **読み取り専用のルートはここで新規発行しない。**
     * GET のたびに users 行が増えると、無料枠の書き込みが一瞬で尽きるため。
     */
    user: PublicUser | null

    /** 接続元の情報。anonId が毎回組み立てる */
    client: import('./lib/clientInfo').ClientInfo

    /**
     * requireUser を通したルートでのみ有効な、確定した書き込み主体。
     * ミドルウェアを付け忘れたルートで参照すると undefined になるので、
     * 書き込み系のルートには必ず requireUser を挟むこと。
     */
    me: PublicUser
  }
}

/** 閲覧者ID。未発行なら空文字（どのレコードにも一致しない） */
export function viewerId(user: PublicUser | null): string {
  return user?.id ?? ''
}
