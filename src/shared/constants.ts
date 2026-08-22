/**
 * 前後で共有する制限値。クライアントの事前チェックとサーバの検証で
 * 同じ定数を参照することで「片方だけ緩い」状態を作らない。
 */

export const MAX_IMAGES = 4
export const MIN_IMAGES = 1

/**
 * 1枚あたりの受け入れ上限。
 *
 * 画像は D1 の images.data（BLOB）に入れるため、
 * D1 の「文字列・BLOB・1行あたり 2,000,000 バイト」上限に収める必要がある。
 * 他の列とオーバーヘッドの余裕を見て 1MB に切っている。
 * クライアントで圧縮済みなら通常 100〜250KB 程度に収まる。
 */
export const MAX_IMAGE_BYTES = 1024 * 1024

/** D1 の行サイズ上限（参考値・検証メッセージ用） */
export const D1_MAX_ROW_BYTES = 2_000_000

/**
 * クライアント側リサイズの長辺。
 * R2 を使わず D1 に入れる構成なので、保存容量（無料プランで 500MB/DB）を
 * 節約するため 1600px から 1200px に下げている。
 */
export const RESIZE_MAX_EDGE = 1200
export const RESIZE_QUALITY = 0.8

export const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const
export type AllowedMime = (typeof ALLOWED_MIME)[number]

export const MIME_EXT: Record<AllowedMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

export const MAX_CAPTION_LENGTH = 500
export const MAX_COMMENT_LENGTH = 500
export const MAX_DISPLAY_NAME_LENGTH = 24

/** リアクションは固定6種。任意文字列を許すと集計テーブルが汚れるため。 */
export const EMOJIS = ['👍', '❤️', '😂', '😮', '🎉', '🔥'] as const
export type Emoji = (typeof EMOJIS)[number]

export const FEED_PAGE_SIZE = 12
export const FEED_PAGE_SIZE_MAX = 50

/** レート制限（1時間あたり） */
export const RATE_LIMIT = {
  post: 10,
  comment: 30,
  reaction: 200,
} as const

export const COOKIE_NAME = 'picview_uid'
export const COOKIE_MAX_AGE = 60 * 60 * 24 * 400 // 400日（ブラウザ上限）

/** 表示名の自動生成用 */
export const NAME_ADJECTIVES = [
  'ゆかいな', 'しずかな', 'まぶしい', 'ねむたい', 'すばやい',
  'やわらかい', 'まるい', 'つめたい', 'あたたかい', 'ふしぎな',
] as const

export const NAME_ANIMALS = [
  'カワウソ', 'ペンギン', 'ハリネズミ', 'アルパカ', 'カピバラ',
  'フクロウ', 'ラッコ', 'シマエナガ', 'ウォンバット', 'マナティー',
] as const
