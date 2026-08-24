import { z } from 'zod'
import {
  ADMIN_PAGE_SIZE,
  ADMIN_PAGE_SIZE_MAX,
  EMOJIS,
  FEED_PAGE_SIZE,
  FEED_PAGE_SIZE_MAX,
  MAX_CAPTION_LENGTH,
  MAX_COMMENT_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_IMAGES,
  MIN_IMAGES,
} from './constants'

/**
 * サーバの zValidator とクライアントの入力チェックで同じスキーマを使う。
 * ここが「型もバリデーションも1箇所」の要。
 */

export const emojiSchema = z.enum(EMOJIS)

export const captionSchema = z
  .string()
  .max(MAX_CAPTION_LENGTH, `キャプションは${MAX_CAPTION_LENGTH}文字以内で入力してください`)

export const commentBodySchema = z
  .string()
  .trim()
  .min(1, 'コメントを入力してください')
  .max(MAX_COMMENT_LENGTH, `コメントは${MAX_COMMENT_LENGTH}文字以内で入力してください`)

export const displayNameSchema = z
  .string()
  .trim()
  .min(1, '表示名を入力してください')
  .max(MAX_DISPLAY_NAME_LENGTH, `表示名は${MAX_DISPLAY_NAME_LENGTH}文字以内で入力してください`)

/** GET /api/posts のクエリ */
export const feedQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(FEED_PAGE_SIZE_MAX).default(FEED_PAGE_SIZE),
})

/** PATCH /api/posts/:id */
export const updatePostSchema = z.object({
  caption: captionSchema,
})

/** POST /api/posts/:id/comments */
export const createCommentSchema = z.object({
  body: commentBodySchema,
})

/** PATCH /api/me */
export const updateMeSchema = z.object({
  displayName: displayNameSchema,
})

/**
 * multipart の `meta` フィールド。
 * Workers では画像をデコードできないので、寸法はクライアント申告を受け取る。
 * （表示時のレイアウトシフト防止が目的なので、多少ずれても実害はない）
 */
export const imageMetaSchema = z
  .array(
    z.object({
      width: z.number().int().min(1).max(20000),
      height: z.number().int().min(1).max(20000),
    }),
  )
  .min(MIN_IMAGES)
  .max(MAX_IMAGES)

export const idParamSchema = z.object({
  id: z.string().min(1).max(64),
})

/** POST /api/admin/login */
export const adminLoginSchema = z.object({
  password: z.string().min(1, 'パスワードを入力してください').max(256),
})

/** GET /api/admin/posts, /api/admin/users のクエリ */
export const adminFeedQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(ADMIN_PAGE_SIZE_MAX).default(ADMIN_PAGE_SIZE),
})

export const reactionParamSchema = z.object({
  id: z.string().min(1).max(64),
  emoji: emojiSchema,
})
