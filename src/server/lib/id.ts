const B32 = '0123456789abcdefghjkmnpqrstvwxyz' // Crockford風（i, l, o, u を除く）

function randomChars(n: number): string {
  const bytes = new Uint8Array(n)
  crypto.getRandomValues(bytes)
  let out = ''
  for (const b of bytes) out += B32[b % 32]
  return out
}

/**
 * 時刻でソート可能な短いID。
 * 先頭10文字が Date.now() の base32 なので、辞書順 = 時系列順になる。
 * カーソルページングの tie-break が安定する。
 */
export function newId(prefix: string): string {
  const t = Date.now()
  let time = ''
  let n = t
  for (let i = 0; i < 10; i++) {
    time = B32[n % 32] + time
    n = Math.floor(n / 32)
  }
  return `${prefix}_${time}${randomChars(10)}`
}

/** R2 キー用に、ファイル内容の SHA-256 先頭16桁を返す */
export async function contentHash(buf: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buf)
  const bytes = new Uint8Array(digest)
  let hex = ''
  for (let i = 0; i < 8; i++) hex += bytes[i]!.toString(16).padStart(2, '0')
  return hex
}
