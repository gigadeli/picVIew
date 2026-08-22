import { ALLOWED_MIME, MAX_IMAGE_BYTES, MIME_EXT, type AllowedMime } from '../../shared/constants'
import { badRequest, payloadTooLarge } from './errors'

/**
 * Content-Type はクライアントの自己申告なので信用しない。
 * 先頭バイト（マジックナンバー）で実体を判定する。
 */
export function sniffMime(buf: ArrayBuffer): AllowedMime | null {
  const b = new Uint8Array(buf)
  if (b.length < 12) return null

  // JPEG: FF D8 FF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) {
    return 'image/png'
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) {
    return 'image/webp'
  }

  return null
}

export type VerifiedImage = {
  buffer: ArrayBuffer
  mime: AllowedMime
  ext: string
  size: number
}

/** サイズ・実体 MIME を検証し、確定した情報を返す */
export async function verifyImage(file: File, index: number): Promise<VerifiedImage> {
  if (file.size === 0) {
    throw badRequest(`${index + 1}枚目のファイルが空です`)
  }
  if (file.size > MAX_IMAGE_BYTES) {
    // D1 の1行あたり 2MB 上限に収める必要があるため、R2 構成より厳しい
    throw payloadTooLarge(
      `${index + 1}枚目が大きすぎます（1枚あたり ${Math.floor(MAX_IMAGE_BYTES / 1024)}KB まで）`,
    )
  }

  const buffer = await file.arrayBuffer()
  const mime = sniffMime(buffer)
  if (!mime) {
    throw badRequest(
      `${index + 1}枚目の形式に対応していません（${ALLOWED_MIME.join(' / ')} のみ）`,
    )
  }

  return { buffer, mime, ext: MIME_EXT[mime], size: file.size }
}

/**
 * D1 から読み出した BLOB を Uint8Array に正規化する。
 *
 * D1 は BLOB を ArrayBuffer ではなく **number[]（バイト値の配列）** で返すことがある。
 * ローカル（Miniflare）とリモートで挙動が揺れる既知の差分なので、
 * 受け取る側でどちらでも扱えるようにしておく。
 * これを忘れると `new Response(blob)` が配列の文字列表現を返してしまい、
 * 「画像が壊れているのに 200 が返る」という気づきにくい壊れ方をする。
 */
export function toArrayBuffer(value: unknown): ArrayBuffer {
  if (value instanceof ArrayBuffer) return value

  // TypedArray / DataView は、ビューが指す範囲だけを切り出す。
  // .buffer をそのまま返すと前後の余剰バイトまで含んでしまうことがある。
  if (ArrayBuffer.isView(value)) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer
  }

  // D1 が number[] で返してくるケース
  if (Array.isArray(value)) return Uint8Array.from(value as number[]).buffer

  throw new Error(
    `D1 から予期しない BLOB 表現が返りました: ${Object.prototype.toString.call(value)}`,
  )
}
