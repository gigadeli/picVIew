-- レビューで判明した問題の修正。

-- 1) access_count は「アクセス回数」ではなかった。
--    書き込みを間引いている以上ここに入るのは「更新が起きた回数」であり、
--    しかも回線が安定している人と IP が揺れる人で意味が変わっていた。
--    名前を実態に合わせる。
ALTER TABLE users RENAME COLUMN access_count TO touch_count;

-- 2) レート制限を「ユーザー単位」から「ユーザー + 同一IP」に広げたため、
--    作成者 × 期間での絞り込みが各テーブルで必要になった。
CREATE INDEX IF NOT EXISTS idx_posts_author_created    ON posts(author_id, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_author_created ON comments(author_id, created_at);
CREATE INDEX IF NOT EXISTS idx_reactions_user_created  ON reactions(user_id, created_at);

-- 3) 新規発行の IP 単位スロットリングで users(last_ip_hash, created_at) を引く。
--    0002 の idx_users_ip_hash だけだと created_at で絞れない。
CREATE INDEX IF NOT EXISTS idx_users_ip_created ON users(last_ip_hash, created_at);
