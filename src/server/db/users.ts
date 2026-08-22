import type { PublicUser } from '../../shared/types'

type UserRow = { id: string; display_name: string }

export async function findUser(db: D1Database, id: string): Promise<PublicUser | null> {
  const row = await db
    .prepare('SELECT id, display_name FROM users WHERE id = ?')
    .bind(id)
    .first<UserRow>()
  return row ? { id: row.id, displayName: row.display_name } : null
}

export async function insertUser(db: D1Database, user: PublicUser): Promise<void> {
  await db
    .prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)')
    .bind(user.id, user.displayName, Date.now())
    .run()
}

export async function updateDisplayName(
  db: D1Database,
  id: string,
  displayName: string,
): Promise<void> {
  await db
    .prepare('UPDATE users SET display_name = ? WHERE id = ?')
    .bind(displayName, id)
    .run()
}
