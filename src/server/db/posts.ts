import type { Emoji } from '../../shared/constants'
import type { Paginated, Post, PostImage } from '../../shared/types'

// --- 行の型 ------------------------------------------------------------------

type PostRow = {
  id: string
  caption: string
  created_at: number
  author_id: string
  display_name: string
}

/** 注意: data（BLOB）は含めない。実体は /img が db/images.ts 経由で1枚ずつ引く。 */
type ImageRow = {
  id: string
  post_id: string
  ext: string
  width: number
  height: number
  position: number
}

type ReactionCountRow = { post_id: string; emoji: string; n: number }
type MyReactionRow = { post_id: string; emoji: string }
type CommentCountRow = { post_id: string; n: number }

// --- カーソル ----------------------------------------------------------------

/**
 * (created_at, id) の複合カーソル。
 * OFFSET を使わないので、ページング中に新規投稿が入っても行がずれない。
 */
export function encodeCursor(createdAt: number, id: string): string {
  return btoa(`${createdAt}:${id}`).replace(/=+$/, '')
}

export function decodeCursor(cursor: string): { createdAt: number; id: string } | null {
  try {
    const padded = cursor + '='.repeat((4 - (cursor.length % 4)) % 4)
    const decoded = atob(padded)
    const sep = decoded.indexOf(':')
    if (sep < 0) return null
    const createdAt = Number(decoded.slice(0, sep))
    const id = decoded.slice(sep + 1)
    if (!Number.isFinite(createdAt) || id.length === 0) return null
    return { createdAt, id }
  } catch {
    return null
  }
}

// --- ハイドレーション ---------------------------------------------------------

function placeholders(n: number): string {
  return new Array(n).fill('?').join(',')
}

/**
 * posts の行に、画像・リアクション集計・コメント数をまとめて足す。
 *
 * N+1 を避けるため、ページ分の post_id をまとめて IN で引き、
 * 4本のクエリを db.batch() で1往復にする。
 */
async function hydrate(db: D1Database, rows: PostRow[], viewerId: string): Promise<Post[]> {
  if (rows.length === 0) return []

  const ids = rows.map((r) => r.id)
  const ph = placeholders(ids.length)

  // batch() は渡した文と同じ数・同じ順で結果を返すので、添字は必ず存在する
  const batched = await db.batch<ImageRow | ReactionCountRow | MyReactionRow | CommentCountRow>([
    // data 列は意図的に除外している（フィード1ページで数MB引かないため）。
    // 拡張子だけ content_type から導出して URL に付ける。
    db
      .prepare(
        `SELECT id, post_id, width, height, position,
                CASE content_type
                  WHEN 'image/webp' THEN 'webp'
                  WHEN 'image/png'  THEN 'png'
                  ELSE 'jpg'
                END AS ext
           FROM images WHERE post_id IN (${ph}) ORDER BY post_id, position`,
      )
      .bind(...ids),
    db
      .prepare(
        `SELECT post_id, emoji, COUNT(*) AS n
           FROM reactions WHERE post_id IN (${ph}) GROUP BY post_id, emoji`,
      )
      .bind(...ids),
    db
      .prepare(
        `SELECT post_id, emoji FROM reactions WHERE post_id IN (${ph}) AND user_id = ?`,
      )
      .bind(...ids, viewerId),
    db
      .prepare(
        `SELECT post_id, COUNT(*) AS n
           FROM comments WHERE post_id IN (${ph}) AND deleted_at IS NULL GROUP BY post_id`,
      )
      .bind(...ids),
  ])

  const imagesByPost = new Map<string, PostImage[]>()
  for (const r of batched[0]!.results as ImageRow[]) {
    const list = imagesByPost.get(r.post_id) ?? []
    list.push({
      id: r.id,
      // 拡張子は見栄え用。/img 側はこれを無視し、正規形でキャッシュキーを作る
      url: `/img/${r.id}.${r.ext}`,
      width: r.width,
      height: r.height,
    })
    imagesByPost.set(r.post_id, list)
  }

  const reactionsByPost = new Map<string, Partial<Record<Emoji, number>>>()
  for (const r of batched[1]!.results as ReactionCountRow[]) {
    const map = reactionsByPost.get(r.post_id) ?? {}
    map[r.emoji as Emoji] = r.n
    reactionsByPost.set(r.post_id, map)
  }

  const mineByPost = new Map<string, Emoji[]>()
  for (const r of batched[2]!.results as MyReactionRow[]) {
    const list = mineByPost.get(r.post_id) ?? []
    list.push(r.emoji as Emoji)
    mineByPost.set(r.post_id, list)
  }

  const commentsByPost = new Map<string, number>()
  for (const r of batched[3]!.results as CommentCountRow[]) {
    commentsByPost.set(r.post_id, r.n)
  }

  return rows.map((r) => ({
    id: r.id,
    caption: r.caption,
    createdAt: r.created_at,
    author: { id: r.author_id, displayName: r.display_name },
    images: imagesByPost.get(r.id) ?? [],
    reactions: reactionsByPost.get(r.id) ?? {},
    myReactions: mineByPost.get(r.id) ?? [],
    commentCount: commentsByPost.get(r.id) ?? 0,
    isMine: r.author_id === viewerId,
  }))
}

// --- 参照 --------------------------------------------------------------------

const SELECT_POST = `
  SELECT p.id, p.caption, p.created_at, p.author_id, u.display_name
    FROM posts p
    JOIN users u ON u.id = p.author_id
`

export async function listPosts(
  db: D1Database,
  viewerId: string,
  opts: { cursor?: string | undefined; limit: number },
): Promise<Paginated<Post>> {
  const cur = opts.cursor ? decodeCursor(opts.cursor) : null

  // limit + 1 件取って、余ったら次ページありと判断する
  const stmt = cur
    ? db
        .prepare(
          `${SELECT_POST}
            WHERE p.deleted_at IS NULL
              AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))
            ORDER BY p.created_at DESC, p.id DESC
            LIMIT ?`,
        )
        .bind(cur.createdAt, cur.createdAt, cur.id, opts.limit + 1)
    : db
        .prepare(
          `${SELECT_POST}
            WHERE p.deleted_at IS NULL
            ORDER BY p.created_at DESC, p.id DESC
            LIMIT ?`,
        )
        .bind(opts.limit + 1)

  const { results } = await stmt.all<PostRow>()

  const hasMore = results.length > opts.limit
  const page = hasMore ? results.slice(0, opts.limit) : results
  const last = page[page.length - 1]

  return {
    items: await hydrate(db, page, viewerId),
    nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : null,
  }
}

export async function getPost(
  db: D1Database,
  viewerId: string,
  id: string,
): Promise<Post | null> {
  const row = await db
    .prepare(`${SELECT_POST} WHERE p.id = ? AND p.deleted_at IS NULL`)
    .bind(id)
    .first<PostRow>()
  if (!row) return null
  const [post] = await hydrate(db, [row], viewerId)
  return post ?? null
}

export async function getPostOwner(db: D1Database, id: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT author_id FROM posts WHERE id = ? AND deleted_at IS NULL')
    .bind(id)
    .first<{ author_id: string }>()
  return row?.author_id ?? null
}

// --- 更新 --------------------------------------------------------------------

export type NewImage = {
  id: string
  data: ArrayBuffer
  hash: string
  position: number
  width: number
  height: number
  contentType: string
  size: number
}

/**
 * 投稿と画像を1回の batch() でまとめて書く。
 *
 * R2 構成では「R2 に置く → D1 に書く → 失敗したら R2 を消す」という
 * 補償処理が必要だったが、保存先が D1 だけになったことで
 * **すべてが同じ batch に収まり、本当に原子的**になった。
 * 失敗すれば画像行ごと巻き戻るので、孤児オブジェクトの概念が消える。
 */
export async function insertPostWithImages(
  db: D1Database,
  post: { id: string; authorId: string; caption: string; createdAt: number },
  images: NewImage[],
): Promise<void> {
  await db.batch([
    db
      .prepare('INSERT INTO posts (id, author_id, caption, created_at) VALUES (?, ?, ?, ?)')
      .bind(post.id, post.authorId, post.caption, post.createdAt),
    ...images.map((img) =>
      db
        .prepare(
          `INSERT INTO images
             (id, post_id, position, data, hash, width, height, content_type, size)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          img.id,
          post.id,
          img.position,
          img.data,
          img.hash,
          img.width,
          img.height,
          img.contentType,
          img.size,
        ),
    ),
  ])
}

export async function updateCaption(
  db: D1Database,
  id: string,
  caption: string,
): Promise<void> {
  await db.prepare('UPDATE posts SET caption = ? WHERE id = ?').bind(caption, id).run()
}

/**
 * 投稿を論理削除し、ぶら下がる実体は即座に物理削除する。
 *
 * D1 の容量（無料プランで 500MB/DB）が実質の上限なので、
 * 削除された投稿の BLOB を残しておく余裕はない。
 * コメントとリアクションも、投稿が消えた後に参照される先が無いので同時に消す。
 *
 * 戻り値は削除した画像のID。呼び出し側がエッジキャッシュの掃除に使う。
 */
export async function softDeletePost(db: D1Database, id: string): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT id FROM images WHERE post_id = ?')
    .bind(id)
    .all<{ id: string }>()

  await db.batch([
    db.prepare('UPDATE posts SET deleted_at = ? WHERE id = ?').bind(Date.now(), id),
    db.prepare('DELETE FROM images WHERE post_id = ?').bind(id),
    db.prepare('DELETE FROM comments WHERE post_id = ?').bind(id),
    db.prepare('DELETE FROM reactions WHERE post_id = ?').bind(id),
  ])

  return results.map((r) => r.id)
}
