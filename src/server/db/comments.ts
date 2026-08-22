import type { Comment } from '../../shared/types'

type CommentRow = {
  id: string
  post_id: string
  body: string
  created_at: number
  author_id: string
  display_name: string
}

const SELECT_COMMENT = `
  SELECT c.id, c.post_id, c.body, c.created_at, c.author_id, u.display_name
    FROM comments c
    JOIN users u ON u.id = c.author_id
`

function toComment(r: CommentRow, viewerId: string): Comment {
  return {
    id: r.id,
    postId: r.post_id,
    body: r.body,
    createdAt: r.created_at,
    author: { id: r.author_id, displayName: r.display_name },
    isMine: r.author_id === viewerId,
  }
}

export async function listComments(
  db: D1Database,
  viewerId: string,
  postId: string,
): Promise<Comment[]> {
  const { results } = await db
    .prepare(
      `${SELECT_COMMENT}
        WHERE c.post_id = ? AND c.deleted_at IS NULL
        ORDER BY c.created_at ASC`,
    )
    .bind(postId)
    .all<CommentRow>()
  return results.map((r) => toComment(r, viewerId))
}

export async function insertComment(
  db: D1Database,
  c: { id: string; postId: string; authorId: string; body: string; createdAt: number },
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO comments (id, post_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .bind(c.id, c.postId, c.authorId, c.body, c.createdAt)
    .run()
}

export async function getComment(
  db: D1Database,
  viewerId: string,
  id: string,
): Promise<Comment | null> {
  const row = await db
    .prepare(`${SELECT_COMMENT} WHERE c.id = ? AND c.deleted_at IS NULL`)
    .bind(id)
    .first<CommentRow>()
  return row ? toComment(row, viewerId) : null
}

export async function getCommentOwner(db: D1Database, id: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT author_id FROM comments WHERE id = ? AND deleted_at IS NULL')
    .bind(id)
    .first<{ author_id: string }>()
  return row?.author_id ?? null
}

export async function softDeleteComment(db: D1Database, id: string): Promise<void> {
  await db.prepare('UPDATE comments SET deleted_at = ? WHERE id = ?').bind(Date.now(), id).run()
}
