-- picVIew 初期スキーマ
-- 適用: npx wrangler d1 migrations apply picview --local

PRAGMA foreign_keys = ON;

-- 匿名ユーザー ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id           TEXT    PRIMARY KEY,
  display_name TEXT    NOT NULL,
  created_at   INTEGER NOT NULL
);

-- 投稿 -----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS posts (
  id         TEXT    PRIMARY KEY,
  author_id  TEXT    NOT NULL REFERENCES users(id),
  caption    TEXT    NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);

-- フィードは created_at DESC, id DESC の複合カーソルで引くのでこの並びで張る
CREATE INDEX IF NOT EXISTS idx_posts_feed
  ON posts(created_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_posts_author ON posts(author_id);

-- 画像（1投稿につき最大4行）-------------------------------------------------
-- 実体を BLOB としてこの行に持つ。D1 の「1行あたり 2MB」上限があるため、
-- クライアント側で WebP 圧縮したうえでサーバも受け入れサイズを制限する。
--
-- 重要: 一覧取得では data 列を絶対に SELECT しないこと。
-- 12件 × 4枚 × 200KB ≒ 10MB を1リクエストで読むことになる。
-- SQLite は大きな BLOB をオーバーフローページに置くので、
-- 列を選ばなければ読み取りコストもかからない。
CREATE TABLE IF NOT EXISTS images (
  id           TEXT    PRIMARY KEY,
  post_id      TEXT    NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  position     INTEGER NOT NULL,
  data         BLOB    NOT NULL,
  hash         TEXT    NOT NULL,          -- 内容の SHA-256 先頭16桁。ETag に使う
  width        INTEGER NOT NULL,
  height       INTEGER NOT NULL,
  content_type TEXT    NOT NULL,
  size         INTEGER NOT NULL,
  UNIQUE(post_id, position)
);

CREATE INDEX IF NOT EXISTS idx_images_post ON images(post_id, position);

-- リアクション ---------------------------------------------------------------
-- 複合主キーでトグルの冪等性を担保する（ON CONFLICT DO NOTHING / DELETE）
CREATE TABLE IF NOT EXISTS reactions (
  post_id    TEXT    NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    TEXT    NOT NULL REFERENCES users(id),
  emoji      TEXT    NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id, emoji)
);

CREATE INDEX IF NOT EXISTS idx_reactions_post ON reactions(post_id);

-- コメント -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS comments (
  id         TEXT    PRIMARY KEY,
  post_id    TEXT    NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id  TEXT    NOT NULL REFERENCES users(id),
  body       TEXT    NOT NULL,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at);
