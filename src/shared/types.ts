import type { Emoji } from './constants'

/** API のレスポンス DTO。サーバの実装とクライアントの表示が共有する。 */

export type PublicUser = {
  id: string
  displayName: string
}

export type PostImage = {
  id: string
  url: string
  width: number
  height: number
}

export type Post = {
  id: string
  caption: string
  createdAt: number
  author: PublicUser
  images: PostImage[]
  /** 絵文字 → 件数。0件の絵文字はキーごと存在しない */
  reactions: Partial<Record<Emoji, number>>
  /** 自分が押している絵文字 */
  myReactions: Emoji[]
  commentCount: number
  isMine: boolean
}

export type Comment = {
  id: string
  postId: string
  body: string
  createdAt: number
  author: PublicUser
  isMine: boolean
}

export type Paginated<T> = {
  items: T[]
  nextCursor: string | null
}

/** --- 管理画面 --------------------------------------------------------------
 * これらの DTO は管理者だけが取得できる。IP や UA など個人情報を含むため、
 * 通常の /api/* からは絶対に返さないこと。
 */

export type AdminPostSummary = {
  id: string
  caption: string
  createdAt: number
  /** 論理削除済みなら削除時刻。未削除なら null */
  deletedAt: number | null
  author: PublicUser
  imageCount: number
  commentCount: number
  reactionCount: number
  /** 先頭画像のサムネイルURL。未削除で画像がある場合のみ */
  thumbUrl: string | null
}

/**
 * 管理操作の監査ログ1件。
 * snapshot は削除直前の内容を収めた JSON 文字列（構造は action ごとに異なる）。
 */
export type AdminAction = {
  id: string
  action: string
  targetType: string
  targetId: string
  actorIp: string | null
  actorIpHash: string | null
  createdAt: number
  snapshot: string | null
}

export type AdminUser = {
  id: string
  displayName: string
  createdAt: number
  lastSeenAt: number | null
  /** 接続元情報の更新が起きた回数（＝おおよそのアクセス頻度） */
  touchCount: number
  postCount: number
  commentCount: number
  // 接続元（個人情報。取り扱い注意）
  ip: string | null
  ipHash: string | null
  country: string | null
  region: string | null
  city: string | null
  timezone: string | null
  asn: string | null
  device: string | null
  os: string | null
  browser: string | null
  model: string | null
  ua: string | null
}

export type ApiError = {
  error: {
    message: string
    /** zValidator が弾いた場合のフィールド別メッセージ */
    fields?: Record<string, string[]>
  }
}
