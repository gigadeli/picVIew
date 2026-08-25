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
export const RESIZE_QUALITY = 0.82

/**
 * 1枚目のエンコードで上限を超えたときに、どこまで妥協するか。
 * 品質を先に落とし、下限に当たったら長辺を縮める。
 */
export const MIN_RESIZE_QUALITY = 0.4
export const MIN_RESIZE_MAX_EDGE = 640

/**
 * 圧縮の目標サイズ。受け入れ上限そのものを狙うと、
 * multipart のオーバーヘッド分で弾かれうるので少し余裕を持たせる。
 */
export const IMAGE_SIZE_BUDGET = Math.floor(MAX_IMAGE_BYTES * 0.92)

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

/**
 * レート制限（1時間あたり）。
 * ユーザー単位と IP 単位の両方に適用する。
 * Cookie を捨てれば別人になれる以上、ユーザー単位だけでは制限にならない。
 */
export const RATE_LIMIT = {
  post: 10,
  comment: 30,
  reaction: 200,
} as const

/** 同一 IP からの上限（1時間あたり）。ユーザー単位より緩めに、しかし有限に */
export const RATE_LIMIT_PER_IP = {
  post: 30,
  comment: 90,
  reaction: 600,
  /** 新規ユーザー発行数。Cookie 破棄による無限発行を止める */
  signup: 20,
} as const

/** 追跡列の最大長。ヘッダは全部クライアント任意なので必ず切る */
export const MAX_TRACKING_FIELD_LENGTH = 64
export const MAX_UA_LENGTH = 512

/**
 * 画像のキャッシュ保持時間。
 * 削除された画像がエッジに残り続ける窓でもあるため immutable は付けない。
 * workers.dev には purge API が無く、Cache API の delete は
 * リクエストを処理したコロにしか効かないため、TTL でしか縮められない。
 */
export const IMAGE_CACHE_MAX_AGE = 600

export const COOKIE_NAME = 'picview_uid'
export const COOKIE_MAX_AGE = 60 * 60 * 24 * 400 // 400日（ブラウザ上限）

/**
 * 管理画面のセッション Cookie。
 * 通常ユーザーの匿名 ID とは別物で、ADMIN_PASSWORD を知っている者だけが持てる。
 * 短命にして、放置端末から長く操作できないようにする。
 */
export const COOKIE_ADMIN_NAME = 'picview_admin'
export const COOKIE_ADMIN_MAX_AGE = 60 * 60 * 12 // 12時間

/** 管理画面の一覧ページサイズ（投稿・ユーザー・監査ログ共通） */
export const ADMIN_PAGE_SIZE = 30
export const ADMIN_PAGE_SIZE_MAX = 100

/**
 * 管理ログインの総当たり対策（1ウィンドウあたりの失敗許容数）。
 *
 * 単一パスワードが全ユーザーの個人情報と全投稿の削除権限を守る唯一の関門なので、
 * 通常のレート制限より厳しく、かつ**フェイルクローズ**で設計する。
 *
 * - PER_IP: 同一回線からの失敗。通常の打ち間違いでは到達しない値
 * - GLOBAL: IP を変えながらの総当たりを止めるための全体上限。
 *   到達すると正規の管理者も一時的に締め出されるが、
 *   「無制限に推測され続ける」ほうが害が大きいためこの方針を取る。
 */
export const ADMIN_LOGIN_WINDOW_MS = 15 * 60 * 1000
export const ADMIN_LOGIN_MAX_PER_IP = 10
export const ADMIN_LOGIN_MAX_GLOBAL = 100

/**
 * ADMIN_PASSWORD の最低長。
 * 弱いパスワードのまま公開されると、レート制限があっても現実的に破られる。
 * 短すぎる場合は起動時ではなくログイン時に 503 で設定漏れとして知らせる。
 */
export const ADMIN_PASSWORD_MIN_LENGTH = 12

/** 画像 URL で受け付ける拡張子。これ以外は 404 にしてキャッシュキーを増やさせない */
export const IMAGE_URL_EXTENSIONS = ['webp', 'png', 'jpg', 'jpeg'] as const

/** 表示名の自動生成用 */
export const NAME_ADJECTIVES = [
  'ゆかいな', 'しずかな', 'まぶしい', 'ねむたい', 'すばやい',
  'やわらかい', 'まるい', 'つめたい', 'あたたかい', 'ふしぎな',
] as const

export const NAME_ANIMALS = [
  'カワウソ', 'ペンギン', 'ハリネズミ', 'アルパカ', 'カピバラ',
  'フクロウ', 'ラッコ', 'シマエナガ', 'ウォンバット', 'マナティー',
] as const
