import type { AdminPostSummary, AdminUser, Paginated } from '../../shared/types'
import { decodeCursor, encodeCursor } from './posts'

/**
 * 管理画面用の参照クエリ。
 *
 * 一覧は通常フィードと同じ (created_at, id) 複合カーソルでページングする。
 * OFFSET を使わないので、閲覧中に新規データが入っても行がずれない。
 */

// --- 投稿一覧（削除済みも含む）------------------------------------------------

type AdminPostRow = {
  id: string
  caption: string
  created_at: number
  deleted_at: number | null
  author_id: string
  display_name: string
  image_count: number
  comment_count: number
  reaction_count: number
  thumb_id: string | null
  thumb_ct: string | null
}

function thumbExt(contentType: string | null): string {
  if (contentType === 'image/webp') return 'webp'
  if (contentType === 'image/png') return 'png'
  return 'jpg'
}

const SELECT_ADMIN_POST = `
  SELECT p.id, p.caption, p.created_at, p.deleted_at, p.author_id, u.display_name,
         (SELECT COUNT(*) FROM images    WHERE post_id = p.id)                       AS image_count,
         (SELECT COUNT(*) FROM comments  WHERE post_id = p.id AND deleted_at IS NULL) AS comment_count,
         (SELECT COUNT(*) FROM reactions WHERE post_id = p.id)                       AS reaction_count,
         (SELECT id           FROM images WHERE post_id = p.id ORDER BY position LIMIT 1) AS thumb_id,
         (SELECT content_type FROM images WHERE post_id = p.id ORDER BY position LIMIT 1) AS thumb_ct
    FROM posts p
    JOIN users u ON u.id = p.author_id
`

export async function listAllPosts(
  db: D1Database,
  opts: { cursor?: string | undefined; limit: number },
): Promise<Paginated<AdminPostSummary>> {
  const cur = opts.cursor ? decodeCursor(opts.cursor) : null

  // 削除済みも含めて「すべての投稿」を新しい順に返す
  const stmt = cur
    ? db
        .prepare(
          `${SELECT_ADMIN_POST}
            WHERE (p.created_at < ? OR (p.created_at = ? AND p.id < ?))
            ORDER BY p.created_at DESC, p.id DESC
            LIMIT ?`,
        )
        .bind(cur.createdAt, cur.createdAt, cur.id, opts.limit + 1)
    : db
        .prepare(
          `${SELECT_ADMIN_POST}
            ORDER BY p.created_at DESC, p.id DESC
            LIMIT ?`,
        )
        .bind(opts.limit + 1)

  const { results } = await stmt.all<AdminPostRow>()

  const hasMore = results.length > opts.limit
  const page = hasMore ? results.slice(0, opts.limit) : results
  const last = page[page.length - 1]

  const items: AdminPostSummary[] = page.map((r) => ({
    id: r.id,
    caption: r.caption,
    createdAt: r.created_at,
    deletedAt: r.deleted_at,
    author: { id: r.author_id, displayName: r.display_name },
    imageCount: r.image_count,
    commentCount: r.comment_count,
    reactionCount: r.reaction_count,
    // 削除済み投稿は実体（画像）が物理削除されているのでサムネイルは出せない
    thumbUrl: r.thumb_id ? `/img/${r.thumb_id}.${thumbExt(r.thumb_ct)}` : null,
  }))

  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : null,
  }
}

// --- ユーザー一覧 -------------------------------------------------------------

type AdminUserRow = {
  id: string
  display_name: string
  created_at: number
  last_seen_at: number | null
  touch_count: number
  last_ip: string | null
  last_ip_hash: string | null
  last_country: string | null
  last_region: string | null
  last_city: string | null
  last_timezone: string | null
  last_asn: string | null
  last_device: string | null
  last_os: string | null
  last_browser: string | null
  last_model: string | null
  last_ua: string | null
  post_count: number
  comment_count: number
}

const SELECT_ADMIN_USER = `
  SELECT u.id, u.display_name, u.created_at, u.last_seen_at, u.touch_count,
         u.last_ip, u.last_ip_hash, u.last_country, u.last_region, u.last_city,
         u.last_timezone, u.last_asn, u.last_device, u.last_os, u.last_browser,
         u.last_model, u.last_ua,
         (SELECT COUNT(*) FROM posts    WHERE author_id = u.id AND deleted_at IS NULL) AS post_count,
         (SELECT COUNT(*) FROM comments WHERE author_id = u.id AND deleted_at IS NULL) AS comment_count
    FROM users u
`

export async function listAllUsers(
  db: D1Database,
  opts: { cursor?: string | undefined; limit: number },
): Promise<Paginated<AdminUser>> {
  const cur = opts.cursor ? decodeCursor(opts.cursor) : null

  // 登録の新しい順。created_at は必ず入っているのでカーソルが安定する
  const stmt = cur
    ? db
        .prepare(
          `${SELECT_ADMIN_USER}
            WHERE (u.created_at < ? OR (u.created_at = ? AND u.id < ?))
            ORDER BY u.created_at DESC, u.id DESC
            LIMIT ?`,
        )
        .bind(cur.createdAt, cur.createdAt, cur.id, opts.limit + 1)
    : db
        .prepare(
          `${SELECT_ADMIN_USER}
            ORDER BY u.created_at DESC, u.id DESC
            LIMIT ?`,
        )
        .bind(opts.limit + 1)

  const { results } = await stmt.all<AdminUserRow>()

  const hasMore = results.length > opts.limit
  const page = hasMore ? results.slice(0, opts.limit) : results
  const last = page[page.length - 1]

  const items: AdminUser[] = page.map((r) => ({
    id: r.id,
    displayName: r.display_name,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    touchCount: r.touch_count,
    postCount: r.post_count,
    commentCount: r.comment_count,
    ip: r.last_ip,
    ipHash: r.last_ip_hash,
    country: r.last_country,
    region: r.last_region,
    city: r.last_city,
    timezone: r.last_timezone,
    asn: r.last_asn,
    device: r.last_device,
    os: r.last_os,
    browser: r.last_browser,
    model: r.last_model,
    ua: r.last_ua,
  }))

  return {
    items,
    nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : null,
  }
}
