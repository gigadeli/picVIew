import { COOKIE_ADMIN_MAX_AGE } from '../../shared/constants'

/**
 * 管理画面の認証ヘルパ。
 *
 * 通常ユーザーはアカウントを持たない（匿名ID方式）ので、
 * 管理者は「ADMIN_PASSWORD を知っていること」だけで認証する。
 */

/**
 * 文字列の定数時間比較。
 *
 * `a === b` は最初に違うバイトで打ち切るため、応答時間からパスワードの
 * 一致長が漏れる。
 *
 * ループ長を入力ではなく**固定長**にしている点が重要。
 * `max(a.length, b.length)` で回すと、短い入力を送ったときの所要時間から
 * 秘密の長さが推定できてしまう。両者を固定長のダイジェストに畳んでから
 * 比較することで、入力長に依存しない一定の処理量にする。
 */
export async function timingSafeEqual(a: string, b: string, secret: string): Promise<boolean> {
  // HMAC で固定長（32バイト）に畳んでから比較する。
  // 鍵は毎回同じなので、同じ入力からは同じダイジェストが出る。
  const [da, db] = await Promise.all([hmac(secret, a), hmac(secret, b)])

  let diff = 0
  for (let i = 0; i < da.length; i++) diff |= da[i]! ^ db[i]!
  return diff === 0
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
}

async function hmac(secret: string, message: string): Promise<Uint8Array> {
  const key = await hmacKey(secret)
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return new Uint8Array(sig)
}

function toHex(bytes: Uint8Array, len = bytes.length): string {
  let hex = ''
  for (let i = 0; i < len; i++) hex += bytes[i]!.toString(16).padStart(2, '0')
  return hex
}

/**
 * 現在のパスワードの指紋。
 * これをセッションに埋めておくと、ADMIN_PASSWORD を変更した時点で
 * 既存セッションの指紋が一致しなくなり、まとめて無効化できる。
 */
async function passwordFingerprint(password: string, secret: string): Promise<string> {
  return toHex(await hmac(secret, `admin-pw:${password}`), 8)
}

/**
 * Cookie に載せるセッションの中身を作る。
 *
 * 形式は `<発行時刻(ms)>.<パスワード指紋>`。
 * これを **署名付き Cookie** に入れるので、改ざんは署名検証で弾かれる。
 * 値の中身自体は秘密ではない（指紋は HMAC で原文に戻せない）。
 *
 * 以前はパスワードのみから導出していたため、
 *   - 何度ログインしても同じ値になる（=セッションではなく恒久的なベアラ）
 *   - Max-Age はブラウザへの助言でしかなく、サーバは古い Cookie も永久に受理する
 * という問題があった。発行時刻を埋めてサーバ側で検証する。
 */
export async function issueAdminSession(password: string, secret: string): Promise<string> {
  const fingerprint = await passwordFingerprint(password, secret)
  return `${Date.now()}.${fingerprint}`
}

/** 時計のずれを許容する幅。これを超えて「未来」の発行時刻は拒否する */
const CLOCK_SKEW_MS = 60 * 1000

/**
 * セッションを検証する。
 *
 * 署名検証（getSignedCookie）を通った値を渡すこと。ここでは
 *   1. 現在のパスワードから作った指紋と一致するか（= パスワード変更で失効）
 *   2. 発行から COOKIE_ADMIN_MAX_AGE を過ぎていないか（= サーバ側の有効期限）
 * を見る。
 */
export async function verifyAdminSession(
  value: string | undefined | false,
  password: string,
  secret: string,
  now = Date.now(),
): Promise<boolean> {
  if (typeof value !== 'string') return false

  const sep = value.indexOf('.')
  if (sep <= 0) return false

  const issuedAt = Number(value.slice(0, sep))
  const fingerprint = value.slice(sep + 1)
  if (!Number.isFinite(issuedAt)) return false

  // 有効期限はサーバが持つ。Cookie の Max-Age はブラウザ側の掃除にすぎない
  const age = now - issuedAt
  if (age > COOKIE_ADMIN_MAX_AGE * 1000) return false
  if (age < -CLOCK_SKEW_MS) return false

  const expected = await passwordFingerprint(password, secret)
  // 指紋同士の比較。長さは固定なので単純比較でも情報は漏れないが、
  // 経路を1本にするため同じヘルパを使う。
  return timingSafeEqual(fingerprint, expected, secret)
}
