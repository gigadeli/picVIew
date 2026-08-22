import { toArrayBuffer } from '../lib/images'

export type StoredImage = {
  bytes: ArrayBuffer
  contentType: string
  hash: string
}

/**
 * 画像1枚の実体を取り出す。
 *
 * data 列を SELECT するのはこの関数だけ。
 * 一覧や詳細のクエリでうっかり data を混ぜると、
 * 1リクエストで数MB を D1 から引くことになる。
 */
export async function getImage(db: D1Database, id: string): Promise<StoredImage | null> {
  const row = await db
    .prepare('SELECT data, content_type, hash FROM images WHERE id = ?')
    .bind(id)
    .first<{ data: unknown; content_type: string; hash: string }>()

  if (!row) return null

  return {
    bytes: toArrayBuffer(row.data),
    contentType: row.content_type,
    hash: row.hash,
  }
}
