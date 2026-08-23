import type { PublicUser } from '../../shared/types'
import type { ClientInfo } from '../lib/clientInfo'

/**
 * 接続元情報の更新間隔。
 * D1 無料枠の書き込みは 10万行/日なので、毎リクエスト UPDATE はしない。
 */
export const TOUCH_INTERVAL_MS = 10 * 60 * 1000

/**
 * 書き込み頻度のハードフロア。
 *
 * 「IP か UA が変わったら更新」だけだと、デュアルスタックや CGNAT で
 * 接続元が揺れるクライアントが毎リクエスト UPDATE を起こし、
 * 間引きが完全に無効化される（UA を毎回変えれば意図的にも壊せる）。
 * どんな理由であれ、1ユーザーあたりこの間隔より短い書き込みはしない。
 */
export const MIN_TOUCH_INTERVAL_MS = 60 * 1000

export type UserRecord = PublicUser & {
  lastSeenAt: number | null
  lastIpHash: string | null
  lastUa: string | null
}

type UserRow = {
  id: string
  display_name: string
  last_seen_at: number | null
  last_ip_hash: string | null
  last_ua: string | null
}

export async function findUser(db: D1Database, id: string): Promise<UserRecord | null> {
  const row = await db
    .prepare(
      'SELECT id, display_name, last_seen_at, last_ip_hash, last_ua FROM users WHERE id = ?',
    )
    .bind(id)
    .first<UserRow>()

  if (!row) return null
  return {
    id: row.id,
    displayName: row.display_name,
    lastSeenAt: row.last_seen_at,
    lastIpHash: row.last_ip_hash,
    lastUa: row.last_ua,
  }
}

const TRACKING_COLUMNS = `
  last_seen_at = ?, touch_count = touch_count + 1,
  last_ip = ?, last_ip_hash = ?,
  last_country = ?, last_region = ?, last_city = ?, last_timezone = ?, last_asn = ?,
  last_device = ?, last_os = ?, last_browser = ?, last_model = ?, last_ua = ?
`

function trackingValues(info: ClientInfo, now: number) {
  return [
    now,
    info.ip,
    info.ipHash,
    info.country,
    info.region,
    info.city,
    info.timezone,
    info.asn,
    info.device,
    info.os,
    info.browser,
    info.model,
    info.ua,
  ] as const
}

export async function insertUser(
  db: D1Database,
  user: PublicUser,
  info: ClientInfo,
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO users (
         id, display_name, created_at,
         last_seen_at, touch_count,
         last_ip, last_ip_hash,
         last_country, last_region, last_city, last_timezone, last_asn,
         last_device, last_os, last_browser, last_model, last_ua
       ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(user.id, user.displayName, now, ...trackingValues(info, now))
    .run()
}

/** 最終アクセスの接続元情報を上書きする（履歴は残さない） */
export async function touchUser(
  db: D1Database,
  id: string,
  info: ClientInfo,
  now = Date.now(),
): Promise<void> {
  await db
    .prepare(`UPDATE users SET ${TRACKING_COLUMNS} WHERE id = ?`)
    .bind(...trackingValues(info, now), id)
    .run()
}

/**
 * 書き込むべきか判定する。
 *
 * 1. 直近 MIN_TOUCH_INTERVAL_MS 以内なら、何が変わっていても書かない（上限）
 * 2. TOUCH_INTERVAL_MS 経過していれば書く（通常の更新）
 * 3. その間なら、接続元が変わったときだけ書く
 */
export function shouldTouch(user: UserRecord, info: ClientInfo, now = Date.now()): boolean {
  if (user.lastSeenAt === null) return true

  const elapsed = now - user.lastSeenAt
  if (elapsed < MIN_TOUCH_INTERVAL_MS) return false
  if (elapsed >= TOUCH_INTERVAL_MS) return true

  if (info.ipHash !== null && info.ipHash !== user.lastIpHash) return true
  if (info.ua !== null && info.ua !== user.lastUa) return true
  return false
}

/** 直近1時間に同一 IP から発行された匿名ユーザー数 */
export async function countRecentSignups(
  db: D1Database,
  ipHash: string,
  since: number,
): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM users WHERE last_ip_hash = ? AND created_at > ?')
    .bind(ipHash, since)
    .first<{ n: number }>()
  return row?.n ?? 0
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
