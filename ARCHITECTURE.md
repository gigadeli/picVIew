# picVIew — 構成設計書

写真アップロードサイト（Hono + Vite + React + Cloudflare Workers）

- 目的: **Hono の使用感テスト**。実運用の完成度より、Hono の機能（RPC・ミドルウェア・バリデータ・Context型付け）を一通り触れる形を優先する。
- 決定事項: 匿名ID方式 / **D1 のみ**（R2 不使用）/ 単一Worker / 絵文字リアクション複数種

> **改訂 (2026-08-20)**: 当初は画像を R2 に置く設計だったが、R2 は無料枠内でも
> サブスクリプション登録（＝支払い方法の登録）が必要なため、**課金対象を一切持たない**
> D1 のみ構成に変更した。差分は §7 と §13 にまとめている。

---

## 1. 全体アーキテクチャ

```
                 ┌─────────────────────────────────────────┐
  Browser ─────► │        Cloudflare Worker (単一)          │
                 │                                          │
                 │  Static Assets  ◄── /  /post/:id  ...    │ ← React SPA (dist/client)
                 │                                          │
                 │  Hono app       ◄── /api/*               │ ← JSON API
                 │                 ◄── /img/*               │ ← 画像配信
                 └───────────────┬──────────────────────────┘
                                 │
                            ┌────▼─────┐
                            │    D1    │
                            │ posts    │
                            │ images   │ ← 画像実体も BLOB でここ
                            │ comments │
                            │ reactions│
                            │ users    │
                            └──────────┘
```

**なぜ単一 Worker か**

- CORS 設定が丸ごと不要（同一オリジン）。Cookie ベースの匿名IDが素直に効く
- `wrangler deploy` 一発。プレビューURLも1つ
- `@cloudflare/vite-plugin` が dev で workerd を起動するので、**開発時から本番と同じランタイム**。D1 バインディングもローカルエミュレータで動く

リクエストの振り分けは Workers Static Assets が担当する。`not_found_handling: "single-page-application"` を指定すると、静的ファイルに一致しないパスは `index.html` にフォールバックする。

ただし **`run_worker_first` を書かないと `/api/*` まで `index.html` に吸われて API が Worker に届かない**。本構成では `["/*", "!/assets/*"]` とし、ハッシュ付きビルド成果物だけ直配信、それ以外は Worker が先に見る。HTML も Worker 経由で返しているのは、`index.html` の応答に `Accept-CH` を付けるため（§14）。

---

## 2. 技術選定

| レイヤ | 採用 | 補足 |
|---|---|---|
| ランタイム | Cloudflare Workers | `compatibility_flags: ["nodejs_compat"]` |
| サーバFW | Hono v4 | RPC・zValidator・cookie ヘルパを使う |
| ビルド | Vite 7 + `@cloudflare/vite-plugin` | クライアント／Worker を同時にビルド |
| UI | React 19 + TypeScript | SPA（SSRなし。まずは単純さ優先） |
| ルーティング | React Router v7（宣言モード） | ページ3枚程度なので軽量に |
| データ取得 | TanStack Query v5 | 楽観的更新・無限スクロールが楽 |
| APIクライアント | `hono/client` (`hc`) | **今回の目玉。型をサーバから直接共有** |
| バリデーション | Zod + `@hono/zod-validator` | スキーマを `src/shared/` で前後共有 |
| DB | D1 (SQLite) | 生SQL + `prepare().bind()`。ORMは入れない |
| 画像の保存先 | D1 の BLOB 列 | R2 を使わない。1行 2MB 上限に注意 |
| スタイル | Tailwind CSS v4 | Vite プラグイン |
| テスト | Vitest + `@cloudflare/vitest-pool-workers` | `app.request()` でルート単体テスト |

> ORM（Drizzle等）を入れない理由: 今回は Hono の感触を見るのが目的で、D1 の `batch()` や `prepare()` の生の挙動も含めて確認したいため。後から Drizzle に載せ替えても DB スキーマは変わらない。

---

## 3. ディレクトリ構成

```
picVIew/
├─ src/
│  ├─ client/                    # React SPA
│  │  ├─ main.tsx                # entry
│  │  ├─ App.tsx                 # Router
│  │  ├─ api.ts                  # hc<AppType> クライアント
│  │  ├─ routes/
│  │  │  ├─ Feed.tsx             # 一覧（無限スクロール）
│  │  │  ├─ PostDetail.tsx       # 詳細（コメント欄）
│  │  │  └─ NewPost.tsx          # 投稿フォーム
│  │  ├─ components/
│  │  │  ├─ PostCard.tsx
│  │  │  ├─ ImageGrid.tsx        # 1〜4枚のレイアウト切替
│  │  │  ├─ Uploader.tsx         # D&D + プレビュー + 並べ替え
│  │  │  ├─ ReactionBar.tsx
│  │  │  └─ CommentList.tsx
│  │  └─ lib/
│  │     ├─ resizeImage.ts       # canvas でリサイズ+WebP変換
│  │     └─ queries.ts           # TanStack Query hooks
│  │
│  ├─ server/                    # Hono
│  │  ├─ index.ts                # Worker entry / AppType export
│  │  ├─ routes/
│  │  │  ├─ posts.ts             # 投稿・リアクション・コメント投稿
│  │  │  ├─ comments.ts          # コメント削除
│  │  │  ├─ me.ts
│  │  │  └─ images.ts            # /img/:id.:ext
│  │  ├─ middleware/
│  │  │  ├─ anonId.ts            # 署名付きCookieで匿名ID発行
│  │  │  └─ rateLimit.ts
│  │  ├─ db/
│  │  │  ├─ posts.ts             # クエリ関数（data 列は触らない）
│  │  │  ├─ images.ts            # 画像実体の取り出し専用
│  │  │  ├─ comments.ts
│  │  │  └─ reactions.ts
│  │  └─ lib/
│  │     ├─ images.ts            # MIME 判定 / BLOB 正規化
│  │     ├─ validator.ts         # zValidator ラッパ
│  │     ├─ waitUntil.ts         # executionCtx の安全ラッパ
│  │     └─ errors.ts            # HTTPException 変換
│  │
│  └─ shared/                    # 前後で共有
│     ├─ schema.ts               # Zod スキーマ
│     ├─ types.ts                # DTO型
│     └─ constants.ts            # MAX_IMAGES=4, EMOJIS, 上限値
│
├─ migrations/
│  └─ 0001_init.sql
├─ index.html
├─ vite.config.ts
├─ wrangler.jsonc
├─ tsconfig.json
├─ vitest.config.ts
├─ test/
│  └─ api.test.ts                # app.request() によるルートテスト
└─ package.json
```

---

## 4. データモデル（D1）

```sql
-- 匿名ユーザー（接続元の最終値も同じ行に上書きで持つ / 0002 で追加）
CREATE TABLE users (
  id           TEXT PRIMARY KEY,          -- UUID v4
  display_name TEXT NOT NULL,             -- 「ゆかいなカワウソ」等を自動生成、後から変更可
  created_at   INTEGER NOT NULL,          -- unixtime ms

  last_seen_at  INTEGER,                  -- 最終アクセス
  access_count  INTEGER NOT NULL DEFAULT 0,
  last_ip       TEXT,                     -- 生 IP（個人情報。取り扱い注意）
  last_ip_hash  TEXT,                     -- HMAC-SHA256 先頭16桁。集計用
  last_country  TEXT, last_region TEXT, last_city TEXT,
  last_timezone TEXT, last_asn    TEXT,   -- すべて request.cf 由来
  last_device   TEXT,                     -- desktop / mobile / tablet
  last_os       TEXT, last_browser TEXT,  -- Client Hints 優先、無ければ UA から推定
  last_model    TEXT,                     -- 機種名（Client Hints が取れたときだけ）
  last_ua       TEXT                      -- User-Agent 生値（512字で切る）
);
CREATE INDEX idx_users_last_seen ON users(last_seen_at DESC);
CREATE INDEX idx_users_ip_hash   ON users(last_ip_hash);

-- 投稿
CREATE TABLE posts (
  id         TEXT PRIMARY KEY,
  author_id  TEXT NOT NULL REFERENCES users(id),
  caption    TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  deleted_at INTEGER                      -- 論理削除
);
CREATE INDEX idx_posts_created ON posts(created_at DESC) WHERE deleted_at IS NULL;

-- 画像（1投稿につき最大4行）実体もこの行に BLOB として持つ
CREATE TABLE images (
  id           TEXT PRIMARY KEY,
  post_id      TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  position     INTEGER NOT NULL,          -- 0..3 表示順
  data         BLOB NOT NULL,             -- 画像そのもの（D1 の 1行 2MB 上限に注意）
  hash         TEXT NOT NULL,             -- SHA-256 先頭16桁。ETag に使う
  width        INTEGER NOT NULL,
  height       INTEGER NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  UNIQUE(post_id, position)
);
CREATE INDEX idx_images_post ON images(post_id, position);

-- リアクション（トグル。同一ユーザーが複数種の絵文字を付けられる）
CREATE TABLE reactions (
  post_id    TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id),
  emoji      TEXT NOT NULL,               -- constants.ts の固定6種のみ許可
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id, emoji)
);
CREATE INDEX idx_reactions_post ON reactions(post_id);

-- コメント
CREATE TABLE comments (
  id         TEXT PRIMARY KEY,
  post_id    TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id  TEXT NOT NULL REFERENCES users(id),
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX idx_comments_post ON comments(post_id, created_at);
```

**設計メモ**

- `reactions` は複合主キーでトグルの冪等性を担保（`INSERT ... ON CONFLICT DO NOTHING` / `DELETE`）
- 集計は都度 `GROUP BY emoji`。件数が増えたら `posts.reaction_count` の非正規化カラムを足す（今回は不要）
- 投稿は論理削除だが、**画像行は同じ `batch()` で物理削除**する。D1 の容量（無料 500MB/DB）が実質の上限なので、消した投稿の BLOB を残す余裕がない
- D1 に `BEGIN/COMMIT` はない。複数文の原子性は `db.batch([...])` で担保する
- 接続元の記録は**履歴を残さず1行に上書き**する。無料枠の書き込みは 10万行/日なので、閲覧のたびに `UPDATE` すると枠を食い潰す。実際に書くのは「10分経過」または「IP/UA が変化」したときだけで、判定に必要な列は Cookie 検証の `SELECT` に相乗りさせている
- 追跡用の列は **API へ一切出さない**。`c.set('user', …)` に渡すのは `id` と `displayName` だけ。ここに混ぜると投稿の `author` 経由で他人の IP が漏れる
- **一覧クエリで `data` 列を SELECT してはいけない。** 12件 × 4枚 × 200KB ≒ 10MB を1リクエストで読むことになる。SQLite は大きな BLOB をオーバーフローページに置くので、列を選ばなければ読み取りコストもかからない。`data` に触るのは `db/images.ts` の1関数だけに閉じている

---

## 5. API 設計

すべて `/api` プレフィックス。`hono/client` で型付きに呼ぶ。

| Method | Path | 内容 |
|---|---|---|
| GET | `/api/me` | 匿名ID・表示名を返す（Cookie が無ければミドルウェアが発行） |
| PATCH | `/api/me` | 表示名変更 |
| GET | `/api/posts?cursor=&limit=` | 一覧。カーソルページング |
| POST | `/api/posts` | 投稿作成（multipart） |
| GET | `/api/posts/:id` | 詳細（画像・リアクション集計・コメント込み） |
| PATCH | `/api/posts/:id` | caption 編集（本人のみ） |
| DELETE | `/api/posts/:id` | 論理削除（本人のみ） |
| PUT | `/api/posts/:id/reactions` | リアクションの付与/解除（`{ emoji, active }`） |
| GET | `/api/posts/:id/comments` | コメント一覧（削除済み投稿は 404） |
| POST | `/api/posts/:id/comments` | コメント投稿 |
| DELETE | `/api/comments/:id` | コメント削除（本人のみ） |
| GET | `/img/:id.:ext` | D1 から画像を返す（API外・長期キャッシュ） |

**ページング**: `cursor = base64(created_at + ':' + id)` の複合カーソル。`WHERE (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?`。OFFSET は使わない。

**レスポンス例** (`GET /api/posts`)

```jsonc
{
  "items": [{
    "id": "01J...",
    "caption": "散歩中の一枚",
    "createdAt": 1755500000000,
    "author": { "id": "u_...", "displayName": "ゆかいなカワウソ" },
    "images": [{ "id": "i_...", "url": "/img/i_01j....webp", "width": 1200, "height": 800 }],
    "reactions": { "👍": 3, "❤️": 1 },   // 集計
    "myReactions": ["👍"],                 // 自分が押したもの
    "commentCount": 2,
    "isMine": false
  }],
  "nextCursor": "MTc1NTQ..."
}
```

---

## 6. 匿名ID方式

```ts
// src/server/middleware/anonId.ts の方針
// 1. 署名付きCookie "uid" を読む（hono/cookie の getSignedCookie）
// 2. 無ければ crypto.randomUUID() で発行 → users に INSERT → setSignedCookie
//    { httpOnly: true, secure: true, sameSite: 'Lax', maxAge: 400日, path: '/' }
// 3. c.set('user', { id, displayName }) で下流に渡す
```

- 署名鍵は `wrangler secret put COOKIE_SECRET`。改ざんで他人になりすませないようにする
- Hono の `Variables` ジェネリクスに `user` を登録しておくと、`c.get('user')` が全ルートで型付きになる。**この型伝播の気持ちよさが Hono の見どころのひとつ**

```ts
type Env = {
  Bindings: { DB: D1Database; COOKIE_SECRET: string }
  Variables: { user: { id: string; displayName: string } }
}
const app = new Hono<Env>()
```

- 割り切り: Cookie を消せば別人になれる。テスト用途なので許容。所有権チェック（本人のみ削除可）は `author_id === c.get('user').id` で行う

---

## 7. 画像アップロードのフロー

**方式: Worker 経由の multipart POST → D1 の BLOB 列に格納**

```
[Client]
 1. ファイル選択（accept="image/*" multiple, 最大4枚）
 2. resizeImage(): createImageBitmap → OffscreenCanvas
    - 長辺 1200px に縮小
    - canvas.convertToBlob({ type: 'image/webp', quality: 0.8 })
    - 目安 100〜250KB/枚。EXIF が落ちるので位置情報の漏洩対策も兼ねる
 3. FormData に caption + images[] を詰めて POST /api/posts

[Worker / Hono]
 4. await c.req.parseBody({ all: true })  → images を File[] に正規化
 5. 検証: 枚数 ≤ 4 / 各 ≤ 1MB / MIME が image/{jpeg,png,webp}
    ※ ファイル先頭バイトのマジックナンバーも見る（Content-Type は自己申告）
 6. 各ファイルの SHA-256 先頭16桁を取る（ETag 用）
 7. DB.batch([ INSERT posts, INSERT images x N ])  ← これで完了
```

**保存先が D1 だけになったので、書き込みが1回の `batch()` に収まり本当に原子的になった。**
R2 構成では「R2 に置く → D1 に書く → 失敗したら R2 を消す」という補償処理が必要で、
孤児オブジェクトという概念が常につきまとっていた。それが丸ごと消える。

代わりに引き受けた制約:

| 制約 | 値 | 対応 |
|---|---|---|
| D1 の1行あたり最大サイズ | 2,000,000 バイト | 受け入れ上限を 1MB に設定 |
| D1 のDB容量（無料） | 500 MB / DB | 長辺 1200px に圧縮、削除時に BLOB も物理削除 |
| D1 の読み取り行数（無料） | 500万行 / 日 | `/img` をエッジキャッシュに載せる |

**画像配信** (`GET /img/:id.:ext`)

- `Cache-Control: public, max-age=600`。**immutable は付けない**。投稿は削除できるのに immutable を付けると、削除後もブラウザとエッジが最長1年配信し続ける。workers.dev には purge API が無く、Cache API の `delete` はリクエストを処理したコロにしか効かないため、TTL でしか窓を縮められない
- 削除時は best-effort でキャッシュも消すが、他コロに残った分は TTL 切れを待つ
- キャッシュキーは **拡張子もクエリも落とした正規形**。生 URL を鍵にすると `?x=1` を変えるだけで同じ画像に無限の別エントリを作られ、キャッシュが D1 の読み取り枠を守る役目を果たさない
- 許可外の拡張子は 404。任意の拡張子を通すのもキャッシュキーを増やす経路になる
- `ETag` は `images.hash`（SHA-256 先頭16桁）。`If-None-Match` で 304 を返す
- Worker 内で `caches.default` を使いエッジキャッシュにも載せる。
  R2 構成では容量対策だったが、**D1 構成ではキャッシュミスが D1 の行読み取りに直結する**ので、
  ここのキャッシュは実質の生命線になった
- 拡張子はダウンロード時の見栄え用。ルーティングでは無視し、`content_type` 列を正とする

**D1 の BLOB は `number[]` で返ることがある**（ローカルとリモートで揺れる既知の差分）。
`toArrayBuffer()` で ArrayBuffer / TypedArray / number[] のどれでも受けられるようにしている。
これを忘れると「200 は返るのに画像が壊れている」という気づきにくい壊れ方をする。

---

## 8. Hono RPC による型共有

```ts
// src/server/index.ts
const routes = app
  .route('/api/posts', posts)
  .route('/api/comments', comments)
export type AppType = typeof routes
export default app
```

```ts
// src/client/api.ts
import { hc } from 'hono/client'
import type { AppType } from '../server'
export const api = hc<AppType>('/')

// 使用例（パス・パラメータ・レスポンス全部が型付き）
const res = await api.api.posts.$get({ query: { limit: '20' } })
const data = await res.json()   // ← 型推論される
```

**注意点（既知の落とし穴）**

- ルート定義をチェーン（`.route().route()`）で書かないと型が積み上がらない
- ルートが増えると `tsc` が重くなる。遅くなったら「型だけ `.d.ts` に事前コンパイルして import する」公式の回避策を使う
- クライアントは `src/server` を **型としてのみ** import する（`import type`）。値を import すると Worker コードがバンドルに混入する

---

## 9. 設定ファイル

**wrangler.jsonc**

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "picview",
  "main": "./src/server/index.ts",
  "compatibility_date": "2026-08-01",
  "compatibility_flags": ["nodejs_compat"],
  "assets": {
    "directory": "./dist/client",
    "not_found_handling": "single-page-application",
    // これが無いと /api/* まで index.html にフォールバックして API が死ぬ
    "run_worker_first": ["/api/*", "/img/*"]
  },
  "observability": { "enabled": true },
  "d1_databases": [
    { "binding": "DB", "database_name": "picview", "database_id": "<id>", "migrations_dir": "migrations" }
  ],
  // COOKIE_SECRET は vars に書かない。
  // vars に同名キーがあると deploy のたびに secret が平文で上書きされる。
  //   本番     : wrangler secret put COOKIE_SECRET
  //   ローカル : .dev.vars
  "vars": {}
}
```

**vite.config.ts**

```ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cloudflare } from '@cloudflare/vite-plugin'

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare()],
})
```

**主なコマンド**

```bash
npm run dev                  # vite（workerd + D1 ローカルエミュレータ込み）
npm run build                # wrangler types → tsc → vite build
npm test                     # app.request() によるルートテスト
npm run preview              # 本番相当をローカル確認
npm run db:migrate:local     # wrangler d1 migrations apply DB --local
npm run db:migrate:remote    # wrangler d1 migrations apply DB --remote
npm run deploy               # vite build && wrangler deploy
```

---

## 10. 制限値（`src/shared/constants.ts`）

| 項目 | 値 |
|---|---|
| 1投稿の画像枚数 | 1〜4枚 |
| 1枚の最大サイズ（受け入れ） | 1MB |
| リサイズ後の長辺 | 1200px / WebP q0.8 |
| 許可 MIME | image/jpeg, image/png, image/webp |
| caption | 0〜500文字 |
| コメント | 1〜500文字 |
| 表示名 | 1〜24文字 |
| リアクション絵文字 | 👍 ❤️ 😂 😮 🎉 🔥 の6種固定 |
| 投稿レート制限 | 1ユーザー 10件/時 ／ 同一IP 30件/時 |
| コメントレート制限 | 1ユーザー 30件/時 ／ 同一IP 90件/時 |
| リアクションレート制限 | 1ユーザー 200件/時 ／ 同一IP 600件/時 |
| 匿名IDの新規発行 | 同一IP 20件/時 |

絵文字を固定リストにするのは、任意の文字列を許すと集計テーブルが汚れる／XSS・悪用の入り口になるため。Zod の `z.enum(EMOJIS)` で弾く。

---

## 11. 実装フェーズ

| Phase | 内容 | 完了の目安 |
|---|---|---|
| 0 | scaffold（Vite + React + cloudflare plugin + Tailwind）、`/api/health` | `npm run dev` で SPA と API が同一オリジンで動く |
| 1 | D1 マイグレーション、anonId ミドルウェア、`/api/me` | Cookie が発行され、リロードしても同じIDになる |
| 2 | 投稿 CRUD（テキストのみ）+ 一覧 + hc クライアント + TanStack Query | フィードに投稿が並ぶ |
| 3 | 画像アップロード（クライアント圧縮 → D1 BLOB → `/img/*` 配信） | 4枚の投稿が表示され、リロードでキャッシュが効く |
| 4 | リアクション（楽観的更新）+ コメント | トグルが即座に反映される |
| 5 | 仕上げ（無限スクロール、ライトボックス、エラー表示、レート制限） | 一通り触って壊れない |
| 6 | `app.request()` によるルートテスト + デプロイ | 本番URLで動く |

Phase 0〜2 が Hono の中核（ルーティング・ミドルウェア・RPC・バリデータ）を一番濃く触る区間なので、ここは丁寧に。

---

## 12. Hono の評価チェックリスト

テストが目的なので、実装しながら以下を意識して見ると収穫が大きい。

- `Hono<{ Bindings; Variables }>` の型がミドルウェア → ハンドラへどう伝播するか
- `@hono/zod-validator` の `zValidator('form'|'json'|'query'|'param', schema)` の書き味と、エラーレスポンスのカスタマイズ
- RPC (`hc`) の型推論精度と、ルート数が増えたときの tsc の速度
- `c.req.parseBody({ all: true })` と `c.req.formData()` の使い分け
- `hono/cookie` の署名付き Cookie
- `hono/cache` ミドルウェアと `caches.default` の直接操作の差
- `HTTPException` + `app.onError()` によるエラー集約
- `app.request()` だけで（サーバを起動せずに）ルートテストが書けること
- `app.route()` によるルータ分割と、`basePath()` との違い

---

## 13. 未決事項 / 後回しにしたこと

- **SSR**: 初期表示速度が気になるなら Hono の `jsxRenderer` + `vite-ssr-components` で SSR 化できるが、Phase 1 では SPA のまま
- **画像の複数サイズ生成**: サムネイル用の小さい版は今回作らない（1200px 一本）。一覧でも原寸を読むので、投稿数が増えるならサムネイル列を足すのが最初の改善点
- **容量の監視**: 無料プランは 500MB/DB。`SELECT SUM(size) FROM images` で使用量を見られるようにしておくと安心
- **R2 への移行**: 容量が足りなくなったら、`images.data` を R2 に移して `r2_key` 列に差し替える。DTO（`PostImage`）と URL 形式は変わらないので、クライアントは無改修で済む
- **通報・モデレーション**: なし
- **リアルタイム更新**: Durable Objects + WebSocket は面白いが今回のスコープ外

---

## 14. 接続元の記録

`users` テーブルに、最終アクセス時の IP・地理・端末・ブラウザを1行上書きで記録する。履歴は残さない。

| 取得元 | 列 | 備考 |
|---|---|---|
| `cf-connecting-ip` | `last_ip` / `last_ip_hash` | 生 IP と、`COOKIE_SECRET` を鍵にした HMAC-SHA256 の先頭16桁 |
| `request.cf` | `last_country` ほか | 国・地域・市・タイムゾーン・ASN |
| Client Hints | `last_browser` / `last_os` / `last_model` | `sec-ch-ua-*`。取れればこちらを正とする |
| User-Agent | 同上（フォールバック） | Client Hints が無いブラウザ向けの推定 |
| — | `last_seen_at` / `touch_count` | 最終アクセス時刻と**更新回数**（アクセス数ではない） |

**匿名IDは読み取りでは発行しない。** `GET` のたびに `users` 行が増えると、
1リクエスト = 1書き込みで無料枠（10万行/日）を使い切れてしまう。
発行は最初の書き込み（投稿・コメント・リアクション）まで遅らせ、
それまでの訪問者は「ゲスト」としてフィードを匿名で読む。

**書き込みは二重に間引く。** 「10分経過」または「IP/UA が変化」で更新するが、
変化検知だけだとデュアルスタックや CGNAT で接続元が揺れるクライアントが
毎リクエスト `UPDATE` を起こす。**1分のハードフロア**を置き、
理由によらずこれより短い間隔では書かない。

**`Accept-CH` は付ける場所が決まっている。** `sec-ch-ua-model`（機種名）と
`sec-ch-ua-platform-version` は高エントロピー Client Hints なのでサーバから要求が要る。
さらに Chromium は **トップレベルのナビゲーション応答でしか `Accept-CH` を解釈しない**
（"We only parse and persist Client Hints for the top-level document."）。
`/api/*` の JSON に付けても永久に無視されるため、`index.html` を
`ASSETS` バインディング経由で Worker から返し、そこに付けている。

**API へは一切出さない。** `c.set('user', …)` に渡すのは `id` と `displayName` だけ。
追跡用の値を混ぜると投稿の `author` オブジェクト経由で他人の IP が漏れる。
また `sec-ch-ua-*` はすべて詐称可能なので、保存前に64文字（UA は512文字）で切り詰める。

**取り扱い。** IP アドレスは日本の個人情報保護法・GDPR のいずれでも個人情報として扱われる。
公開するならその旨の告知と、古い行から生 IP・UA を落とす運用を用意しておく。

```bash
npm run db:users:local     # ローカルの記録を確認
npm run db:users:remote    # 本番の記録を確認
```

---

## Sources

- [Cloudflare Workers + Vite — Hono](https://hono.dev/docs/getting-started/cloudflare-workers-vite)
- [Vite plugin · Cloudflare Workers docs](https://developers.cloudflare.com/workers/vite-plugin/)
- [Hono · Cloudflare Workers framework guides](https://developers.cloudflare.com/workers/framework-guides/web-apps/more-web-frameworks/hono/)
- [D1 limits · Cloudflare docs](https://developers.cloudflare.com/d1/platform/limits/)
- [SPA routing · Cloudflare Workers docs](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/)
- [hono-vite-react-stack (yusukebe)](https://github.com/yusukebe/hono-vite-react-stack)
