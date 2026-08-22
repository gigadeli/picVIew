import { Hono } from 'hono'
import type { Env } from '../env'
import { notFound } from '../lib/errors'
import { safeWaitUntil } from '../lib/waitUntil'
import { getImage } from '../db/images'

/**
 * D1 から画像を返す。
 *
 * 画像IDは再利用されないので URL は不変 → immutable な長期キャッシュを付けたうえで、
 * エッジの Cache API にも載せる。
 * R2 構成のときと違い、キャッシュミスは D1 の行読み取りに直結する
 * （無料プランは 500万行/日）。ここのキャッシュは容量対策ではなく実質の生命線。
 */
export const images = new Hono<Env>().get('/:name', async (c) => {
  // URL は /img/{imageId}.{ext}。拡張子は保存時の見栄え用なので落とす。
  const name = c.req.param('name')
  const id = name.split('.')[0] ?? ''
  if (!id.startsWith('i_')) throw notFound('画像が見つかりませんでした')

  const ifNoneMatch = c.req.header('if-none-match')
  const notModified = (headers: Headers) => new Response(null, { status: 304, headers })

  const url = new URL(c.req.url)
  const cache = caches.default
  const cacheKey = new Request(url.toString(), { method: 'GET' })

  const cached = await cache.match(cacheKey)
  if (cached) {
    // Cache API が返す Response のヘッダは immutable。
    // そのまま返すと下流の secureHeaders() がヘッダを触った瞬間に
    // "Can't modify immutable headers" で 500 になるため、必ず複製してから返す。
    const headers = new Headers(cached.headers)
    if (ifNoneMatch && ifNoneMatch === headers.get('etag')) return notModified(headers)
    return new Response(cached.body, { status: cached.status, headers })
  }

  const image = await getImage(c.env.DB, id)
  if (!image) throw notFound('画像が見つかりませんでした')

  const etag = `"${image.hash}"`
  const headers = new Headers({
    'content-type': image.contentType,
    'cache-control': 'public, max-age=31536000, immutable',
    etag,
  })

  if (ifNoneMatch === etag) return notModified(headers)

  const res = new Response(image.bytes, { headers })
  safeWaitUntil(c, cache.put(cacheKey, res.clone()))
  return res
})
