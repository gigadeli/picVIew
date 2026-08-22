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

export type ApiError = {
  error: {
    message: string
    /** zValidator が弾いた場合のフィールド別メッセージ */
    fields?: Record<string, string[]>
  }
}
