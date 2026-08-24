-- 管理画面（/admin）のためのインデックスと台帳。
--
-- レビューで判明した3点を直す:
--   1) 管理一覧が全表スキャン + テンポラリB-treeソートになっていた
--   2) 管理ログインに総当たり対策が無かった
--   3) 管理者の削除操作に監査証跡が無く、消した内容も追えなかった

-- 1) 一覧用のインデックス -----------------------------------------------------
--
-- 既存の idx_posts_feed は `WHERE deleted_at IS NULL` の**部分**インデックス。
-- 管理画面は削除済みも表示するためこの条件を外しており、部分インデックスを
-- 使えず毎回全件ソートしていた（EXPLAIN: SCAN p / USE TEMP B-TREE FOR ORDER BY）。
-- 条件なしの同順序インデックスを別に張る。
CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC, id DESC);

-- users も同様。0002 の idx_users_last_seen は last_seen_at 用、
-- 0003 の idx_users_ip_created は (last_ip_hash, created_at) 用で、
-- どちらも created_at 単独の降順ページングには使えなかった。
CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at DESC, id DESC);

-- 2) 管理ログインの試行記録 ---------------------------------------------------
--
-- 専用のカウンタストア（Durable Object / Rate Limiting binding）を持たない構成なので、
-- rateLimit ミドルウェアと同じく D1 の行数で数える。
--
-- 書き込み枠（無料プランで10万行/日）を攻撃者に食わせないため、
-- **上限に達した後は行を増やさない**（アプリ側で判定してから INSERT する）。
CREATE TABLE IF NOT EXISTS admin_login_attempts (
  id         TEXT    PRIMARY KEY,
  ip_hash    TEXT,               -- HMAC済み。cf-connecting-ip が無ければ NULL
  ok         INTEGER NOT NULL,   -- 1=成功 / 0=失敗
  created_at INTEGER NOT NULL
);

-- 「直近N分の失敗数」を IP 単位と全体の2方向から引く
CREATE INDEX IF NOT EXISTS idx_admin_attempts_ip
  ON admin_login_attempts(ip_hash, created_at) WHERE ok = 0;
CREATE INDEX IF NOT EXISTS idx_admin_attempts_time
  ON admin_login_attempts(created_at) WHERE ok = 0;

-- 3) 管理操作の監査ログ -------------------------------------------------------
--
-- 投稿削除は画像BLOB・コメント・リアクションを物理削除するため、
-- 削除後は「何を消したのか」を確認する手段が一切無くなっていた。
-- 誤削除の検証・通報対応・第三者への説明のために、
-- 消える直前の内容を snapshot(JSON) として残す。
CREATE TABLE IF NOT EXISTS admin_actions (
  id            TEXT    PRIMARY KEY,
  action        TEXT    NOT NULL,  -- 'delete_post' など
  target_type   TEXT    NOT NULL,  -- 'post'
  target_id     TEXT    NOT NULL,
  actor_ip      TEXT,              -- 実行者の接続元（個人情報。取り扱い注意）
  actor_ip_hash TEXT,
  created_at    INTEGER NOT NULL,
  snapshot      TEXT               -- 削除直前の内容（JSON）
);

CREATE INDEX IF NOT EXISTS idx_admin_actions_time
  ON admin_actions(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_admin_actions_target
  ON admin_actions(target_type, target_id);
