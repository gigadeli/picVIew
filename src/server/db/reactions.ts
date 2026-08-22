import type { Emoji } from '../../shared/constants'

export type ReactionSummary = {
  counts: Partial<Record<Emoji, number>>
  mine: Emoji[]
}

/**
 * 付与。複合主キー + ON CONFLICT DO NOTHING なので何度呼んでも同じ結果になる。
 * （連打やリトライで件数が二重に増えない）
 */
export async function addReaction(
  db: D1Database,
  postId: string,
  userId: string,
  emoji: Emoji,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO reactions (post_id, user_id, emoji, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (post_id, user_id, emoji) DO NOTHING`,
    )
    .bind(postId, userId, emoji, Date.now())
    .run()
}

export async function removeReaction(
  db: D1Database,
  postId: string,
  userId: string,
  emoji: Emoji,
): Promise<void> {
  await db
    .prepare('DELETE FROM reactions WHERE post_id = ? AND user_id = ? AND emoji = ?')
    .bind(postId, userId, emoji)
    .run()
}

/** 更新後の集計だけを返す。クライアントはこれで楽観的更新を確定させる。 */
export async function summarize(
  db: D1Database,
  postId: string,
  userId: string,
): Promise<ReactionSummary> {
  const batched = await db.batch<{ emoji: string; n?: number }>([
    db
      .prepare('SELECT emoji, COUNT(*) AS n FROM reactions WHERE post_id = ? GROUP BY emoji')
      .bind(postId),
    db
      .prepare('SELECT emoji FROM reactions WHERE post_id = ? AND user_id = ?')
      .bind(postId, userId),
  ])

  const counts: Partial<Record<Emoji, number>> = {}
  for (const r of batched[0]!.results) counts[r.emoji as Emoji] = r.n ?? 0

  return {
    counts,
    mine: batched[1]!.results.map((r) => r.emoji as Emoji),
  }
}
