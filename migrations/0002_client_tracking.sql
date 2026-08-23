-- users に接続元の情報（IP・地理・端末・ブラウザ）を記録する。
--
-- 0001 は本番へ適用済みなので編集せず、追加のマイグレーションとして分ける。
-- SQLite の ALTER TABLE ADD COLUMN は NOT NULL に DEFAULT が要るため、
-- 既定値を持てない列はすべて NULL 許容にしている。
--
-- 方針: 1ユーザー1行に「最終アクセス時の値」を上書きする（履歴は残さない）。
-- D1 無料枠の書き込みは 10万行/日なので、毎リクエスト更新はしない。
-- 実際の更新はアプリ側で「10分経過」または「IP/UAが変化」したときだけに間引く。

ALTER TABLE users ADD COLUMN last_seen_at INTEGER;
ALTER TABLE users ADD COLUMN access_count INTEGER NOT NULL DEFAULT 0;

-- ネットワーク
ALTER TABLE users ADD COLUMN last_ip       TEXT;  -- 生の IP（個人情報。取り扱い注意）
ALTER TABLE users ADD COLUMN last_ip_hash  TEXT;  -- HMAC-SHA256 の先頭16桁。集計用
ALTER TABLE users ADD COLUMN last_country  TEXT;  -- ISO 3166-1 alpha-2
ALTER TABLE users ADD COLUMN last_region   TEXT;
ALTER TABLE users ADD COLUMN last_city     TEXT;
ALTER TABLE users ADD COLUMN last_timezone TEXT;
ALTER TABLE users ADD COLUMN last_asn      TEXT;  -- 「AS2497 IIJ」のような形

-- 端末・ブラウザ
ALTER TABLE users ADD COLUMN last_device   TEXT;  -- desktop / mobile / tablet
ALTER TABLE users ADD COLUMN last_os       TEXT;  -- Windows 10 / iOS 17 など
ALTER TABLE users ADD COLUMN last_browser  TEXT;  -- Chrome 120 など
ALTER TABLE users ADD COLUMN last_model    TEXT;  -- 機種名。Client Hints が取れたときだけ
ALTER TABLE users ADD COLUMN last_ua       TEXT;  -- User-Agent 生値（512字で切る）

CREATE INDEX IF NOT EXISTS idx_users_last_seen ON users(last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_ip_hash   ON users(last_ip_hash);
