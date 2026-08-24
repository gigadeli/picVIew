import type { AdminPostSummary, AdminUser, Paginated } from '../../shared/types'
import { decodeCursor, encodeCursor } from './posts'

/**
 * 管理画面用の参照クエリ。
 *
 * 一覧は通常フィードと同じ (created_at, id) 複合カーソルでページングする。
 * OFFSET を使わないので、閲覧中に新規データが入っても行がずれない。
 *
 * **相関サブクエリを使わないこと。**
 * 当初は件数やサムネイルを SELECT 句のサブクエリで取っていたが、
 * それだと 1ページ = 5 × 行数 のサブクエリになり、
 * さらに ORDER BY がインデックスに乗らず全件ソートになっていた
 * （EXPLAIN: SCAN p / USE TEMP B-TREE FOR ORDER BY）。
 * db/posts.ts の hydrate() と同じく、ページ分のIDを IN でまとめて引き、
 * 複数文を batch() で1往復にする。
 */

function placeholders(n: number): string {
  return new Array(n).fill('?').join(',')
}

// --- 投稿一覧（削除済みも含む）------------------------------------------------

type AdminPostRow = {
  id: string
  caption: string
  created_at: number
  deleted_at: number | null
  author_id: string
  display_name: string
}

type ImageRow = { post_id: string; id: string; content_type: string; position: number }
type CountRow = { post_id: string; n: number }

function thumbExt(contentType: string | null): string {
  if (contentType === 'image/webp') return 'webp'
  if (contentType === 'image/png') return 'png'
  return 'jpg'
}

const SELECT_ADMIN_POST = `
  SELECT p.id, p.caption, p.created_at, p.deleted_at, p.author_id, u.display_name
    FROM posts p
    JOIN users u ON u.id = p.author_id
`

export async function listAllPosts(
  db: D1Database,
  opts: { cursor?: string | undefined; limit: number },
): Promise<Paginated<AdminPostSummary>> {
  const cur = opts.cursor ? decodeCursor(opts.cursor) : null

  // 削除済みも含めて「すべての投稿」を新しい順に返す。
  // 条件なしの ORDER BY なので 0004 の idx_posts_created が効く。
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

  return {
    items: await hydratePosts(db, page),
    nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : null,
  }
}

async function hydratePosts(db: D1Database, rows: AdminPostRow[]): Promise<AdminPostSummary[]> {
  if (rows.length === 0) return []

  const ids = rows.map((r) => r.id)
  const ph = placeholders(ids.length)

  const batched = await db.batch<ImageRow | CountRow>([
    // data(BLOB) は絶対に選ばない。枚数と先頭サムネイルの両方をこの1本でまかなう
    // （以前は image_count / thumb_id / thumb_ct を別々のサブクエリで引いていた）
    db
      .prepare(
        `SELECT post_id, id, content_type, position
           FROM images WHERE post_id IN (${ph}) ORDER BY post_id, position`,
      )
      .bind(...ids),
    db
      .prepare(
        `SELECT post_id, COUNT(*) AS n
           FROM comments WHERE post_id IN (${ph}) AND deleted_at IS NULL GROUP BY post_id`,
      )
      .bind(...ids),
    db
      .prepare(
        `SELECT post_id, COUNT(*) AS n
           FROM reactions WHERE post_id IN (${ph}) GROUP BY post_id`,
      )
      .bind(...ids),
  ])

  const imageCount = new Map<string, number>()
  const thumb = new Map<string, string>()
  for (const r of batched[0]!.results as ImageRow[]) {
    imageCount.set(r.post_id, (imageCount.get(r.post_id) ?? 0) + 1)
    // ORDER BY post_id, position なので最初に来たものが先頭画像
    if (!thumb.has(r.post_id)) thumb.set(r.post_id, `/img/${r.id}.${thumbExt(r.content_type)}`)
  }

  const commentCount = new Map<string, number>()
  for (const r of batched[1]!.results as CountRow[]) commentCount.set(r.post_id, r.n)

  const reactionCount = new Map<string, number>()
  for (const r of batched[2]!.results as CountRow[]) reactionCount.set(r.post_id, r.n)

  return rows.map((r) => ({
    id: r.id,
    caption: r.caption,
    createdAt: r.created_at,
    deletedAt: r.deleted_at,
    author: { id: r.author_id, displayName: r.display_name },
    imageCount: imageCount.get(r.id) ?? 0,
    commentCount: commentCount.get(r.id) ?? 0,
    reactionCount: reactionCount.get(r.id) ?? 0,
    // 削除済み投稿は実体が物理削除されているのでサムネイルは出せない
    thumbUrl: thumb.get(r.id) ?? null,
  }))
}

/**
 * 削除直前の投稿内容をまとめて取り出す（監査ログの snapshot 用）。
 *
 * 画像BLOB・コメント・リアクションは削除で消えてしまい、
 * 後から「何を消したのか」を確認する手段が無くなる。
 * 実体（画像バイト列）までは残せないが、本文と構成は残す。
 */
export async function capturePostSnapshot(db: D1Database, id: string): Promise<unknown> {
  const MAX_COMMENTS = 200

  const batched = await db.batch<Record<string, unknown>>([
    db
      .prepare(
        `SELECT p.id, p.caption, p.created_at, p.author_id, u.display_name
           FROM posts p JOIN users u ON u.id = p.author_id WHERE p.id = ?`,
      )
      .bind(id),
    db
      .prepare('SELECT id, position, hash, width, height, content_type, size FROM images WHERE post_id = ? ORDER BY position')
      .bind(id),
    db
      .prepare(
        `SELECT id, author_id, body, created_at FROM comments
          WHERE post_id = ? AND deleted_at IS NULL ORDER BY created_at LIMIT ?`,
      )
      .bind(id, MAX_COMMENTS),
    db
      .prepare('SELECT emoji, COUNT(*) AS n FROM reactions WHERE post_id = ? GROUP BY emoji')
      .bind(id),
  ])

  // batch() は渡した文と同じ数・同じ順で結果を返すので添字は必ず存在する
  const comments = batched[2]!.results

  return {
    post: batched[0]!.results[0] ?? null,
    images: batched[1]!.results,
    comments,
    commentsTruncated: comments.length >= MAX_COMMENTS,
    reactions: batched[3]!.results,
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
}

type AuthorCountRow = { author_id: string; n: number }

const SELECT_ADMIN_USER = `
  SELECT u.id, u.display_name, u.created_at, u.last_seen_at, u.touch_count,
         u.last_ip, u.last_ip_hash, u.last_country, u.last_region, u.last_city,
         u.last_timezone, u.last_asn, u.last_device, u.last_os, u.last_browser,
         u.last_model, u.last_ua
    FROM users u
`

export async function listAllUsers(
  db: D1Database,
  opts: { cursor?: string | undefined; limit: number },
): Promise<Paginated<AdminUser>> {
  const cur = opts.cursor ? decodeCursor(opts.cursor) : null

  // 登録の新しい順。0004 の idx_users_created が効く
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

  return {
    items: await hydrateUsers(db, page),
    nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : null,
  }
}

async function hydrateUsers(db: D1Database, rows: AdminUserRow[]): Promise<AdminUser[]> {
  if (rows.length === 0) return []

  const ids = rows.map((r) => r.id)
  const ph = placeholders(ids.length)

  const batched = await db.batch<AuthorCountRow>([
    db
      .prepare(
        `SELECT author_id, COUNT(*) AS n FROM posts
          WHERE author_id IN (${ph}) AND deleted_at IS NULL GROUP BY author_id`,
      )
      .bind(...ids),
    db
      .prepare(
        `SELECT author_id, COUNT(*) AS n FROM comments
          WHERE author_id IN (${ph}) AND deleted_at IS NULL GROUP BY author_id`,
      )
      .bind(...ids),
  ])

  const postCount = new Map<string, number>()
  for (const r of batched[0]!.results) postCount.set(r.author_id, r.n)

  const commentCount = new Map<string, number>()
  for (const r of batched[1]!.results) commentCount.set(r.author_id, r.n)

  return rows.map((r) => ({
    id: r.id,
    displayName: r.display_name,
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at,
    touchCount: r.touch_count,
    postCount: postCount.get(r.id) ?? 0,
    commentCount: commentCount.get(r.id) ?? 0,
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
}
