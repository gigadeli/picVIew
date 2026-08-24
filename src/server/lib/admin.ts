/**
 * 管理画面の認証ヘルパ。
 *
 * 通常ユーザーはアカウントを持たない（匿名ID方式）ので、
 * 管理者は「ADMIN_PASSWORD を知っていること」だけで認証する。
 * パスワード照合はタイミング攻撃を避けるため定数時間で比較し、
 * セッションはパスワードから導出したトークンを署名付き Cookie に載せる。
 */

/**
 * 文字列の定数時間比較。
 *
 * `a === b` は最初に違うバイトで打ち切るため、応答時間からパスワードの
 * 一致長が漏れる。長さの差自体は隠せないが、内容の比較は必ず全長を回す。
 */
export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const ba = enc.encode(a)
  const bb = enc.encode(b)
  // 長さが違っても即 return せず、同じ長さのバッファ同士で XOR を回す。
  const len = Math.max(ba.length, bb.length)
  let diff = ba.length ^ bb.length
  for (let i = 0; i < len; i++) {
    diff |= (ba[i] ?? 0) ^ (bb[i] ?? 0)
  }
  return diff === 0
}

/**
 * Cookie に入れるセッショントークンを、パスワードと署名鍵から導出する。
 *
 * 値を固定文字列（"1" 等）にせずパスワード由来にすることで、
 * ADMIN_PASSWORD を変更したら既存の管理セッションが自動的に無効になる。
 * 署名付き Cookie（getSignedCookie）と併用するので改ざんもできない。
 */
export async function adminSessionToken(password: string, secret: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`admin:${password}`))
  const bytes = new Uint8Array(sig)
  let hex = ''
  for (const b of bytes) hex += b.toString(16).padStart(2, '0')
  return hex
}
