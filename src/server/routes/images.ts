import { Hono } from 'hono'
import { IMAGE_CACHE_MAX_AGE, IMAGE_URL_EXTENSIONS } from '../../shared/constants'
import type { Env } from '../env'
import { notFound } from '../lib/errors'
import { safeWaitUntil } from '../lib/waitUntil'
import { getImage } from '../db/images'

/**
 * URL から画像IDを取り出す。`i_xxxx` または `i_xxxx.webp` を受ける。
 * 拡張子は保存時の見栄え用でルーティングには使わないが、
 * **任意の拡張子を通すとキャッシュキーを無限に増やされる**ので、
 * 許可リストにないものは弾く。
 */
function parseImageName(name: string): string | null {
  const dot = name.indexOf('.')
  const id = dot === -1 ? name : name.slice(0, dot)
  const ext = dot === -1 ? null : name.slice(dot + 1).toLowerCase()

  if (!/^i_[0-9a-z]+$/.test(id)) return null
  if (ext !== null && !(IMAGE_URL_EXTENSIONS as readonly string[]).includes(ext)) return null
  return id
}

/**
 * キャッシュキーは常に拡張子もクエリも落とした正規形にする。
 *
 * 以前は生の URL をそのまま鍵にしていたため、`?x=1` を変えるだけで
 * 同じ画像に無限の別エントリを作れてしまい、キャッシュが D1 の
 * 読み取り枠を守る役目を果たしていなかった。
 */
export function imageCacheKey(origin: string, id: string): Request {
  return new Request(new URL(`/img/${id}`, origin).toString(), { method: 'GET' })
}

export const images = new Hono<Env>().get('/:name', async (c) => {
  const id = parseImageName(c.req.param('name'))
  if (!id) throw notFound('画像が見つかりませんでした')

  const url = new URL(c.req.url)
  const ifNoneMatch = c.req.header('if-none-match')
  const notModified = (headers: Headers) => new Response(null, { status: 304, headers })

  const cache = caches.default
  const cacheKey = imageCacheKey(url.origin, id)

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
    // immutable は付けない。投稿は削除できるのに、immutable を付けると
    // 削除後もブラウザとエッジが最長1年配信し続けてしまう。
    // workers.dev には purge API が無く、Cache API の delete は
    // リクエストを処理したコロにしか効かないため、TTL でしか窓を縮められない。
    'cache-control': `public, max-age=${IMAGE_CACHE_MAX_AGE}`,
    etag,
  })

  if (ifNoneMatch === etag) return notModified(headers)

  const res = new Response(image.bytes, { headers })
  safeWaitUntil(c, cache.put(cacheKey, res.clone()))
  return res
})
