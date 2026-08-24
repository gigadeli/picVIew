# picVIew

Hono + Vite + React + Cloudflare Workers の写真投稿テストサイト。
**Hono の使用感を確かめるのが目的**なので、実装の随所に「触ってみて分かったこと」をコメントで残しています。

- 画像は1投稿あたり最大4枚
- 投稿に絵文字リアクション（6種）とコメント
- ログイン不要の匿名ID（署名付き Cookie）
- 単一 Worker で SPA と API を同居
- **画像も含めて保存先は D1 のみ。R2 を使わないので課金対象のリソースがなく、Workers/D1 の無料枠だけで完結する**

構成の詳細は [`ARCHITECTURE.md`](./ARCHITECTURE.md) を参照。

---

## セットアップ

```bash
npm install

# Cloudflare のリソースを作る（初回のみ。カード登録は不要）
npx wrangler d1 create picview        # 出力された database_id を wrangler.jsonc に貼る

# バインディングの型を生成（worker-configuration.d.ts）
npm run cf-typegen

# ローカル D1 にスキーマを流す
npm run db:migrate:local

npm run dev          # http://localhost:5173
```

`npm run dev` は Vite だけでなく **workerd もローカルで起動**します。D1 もエミュレータが立つので、
開発時から本番と同じランタイム・同じバインディングで動きます。

ローカル用のシークレットは `.dev.vars` に置きます（git 管理外）。

```bash
cp .dev.vars.example .dev.vars
```

### 本番へ（手元から）

```bash
npx wrangler d1 create picview          # database_id を wrangler.jsonc に貼る
npx wrangler d1 migrations apply picview --remote
npx wrangler secret put COOKIE_SECRET   # 十分に長いランダム文字列
npx wrangler secret put ADMIN_PASSWORD  # 管理画面のパスワード（12文字以上）
npm run deploy
```

### 本番へ（Workers Builds / Git 連携）

ダッシュボードの **Workers & Pages → 対象 Worker → Settings → Build** で設定します。

| 項目 | 値 |
|---|---|
| ビルドコマンド | `npm run build` |
| デプロイコマンド | `npx wrangler deploy` |

**Git 連携の前に済ませておくこと**（これらは CI ではできません）:

1. `npx wrangler d1 create picview` を実行し、出た `database_id` を `wrangler.jsonc` に貼ってコミットする
   （初期値の `00000000-...` のままだとデプロイが通らない）
2. `npx wrangler d1 migrations apply picview --remote` でリモート D1 にスキーマを流す
   （CI はマイグレーションを流しません）
3. `npx wrangler secret put COOKIE_SECRET` と `npx wrangler secret put ADMIN_PASSWORD` でシークレットを登録する
4. `package-lock.json` をコミットする（`npm ci` が使われ、ビルドが再現可能になる）

> **`COOKIE_SECRET` を `wrangler.jsonc` の `vars` に書かないこと。**
> `vars` に同名のキーがあると、`wrangler deploy` のたびに secret がその平文で上書きされます。
> 本リポジトリでは `vars` を空にし、ローカルは `.dev.vars`、本番は `wrangler secret put` に分けています。

> `worker-configuration.d.ts` は `.gitignore` 対象なので CI には存在しません。
> そのため `npm run build` の先頭で `wrangler types` を実行して生成しています
> （ネットワーク不要なので CI でも確実に動きます）。これが無いと
> `Cannot find name 'D1Database'` で型チェックに失敗します。

### 管理画面（`/admin`）

`/admin` は投稿・ユーザーを横断して見るための管理者専用画面です。通常ユーザーは
アカウントを持たない（匿名ID方式）ため、`ADMIN_PASSWORD` を知っている者だけが
ログインできます。

- **投稿タブ**: すべての投稿（削除済みも含む）を新しい順に一覧。任意の投稿を削除できます
  （画像・コメント・リアクションの実体も物理削除）。
- **ユーザータブ**: 全ユーザーの情報（表示名・投稿/コメント数・接続元 IP・IPハッシュ・地域・
  タイムゾーン・回線・端末・OS・ブラウザ・機種・UA生値）を一覧。
  **IP 等の個人情報を含む**ため取り扱いに注意してください（応答には `Cache-Control: no-store` を付けています）。
- **監査ログタブ**: 管理者による操作の記録。削除は実体を物理削除するため、
  **消える直前の内容（キャプション・画像メタ・コメント本文・リアクション数）を JSON で保存**します。
  誤削除の検証や通報対応のための証跡です。

### 認証と保護

| 項目 | 内容 |
|---|---|
| 方式 | `ADMIN_PASSWORD` によるログイン → 署名付き Cookie `picview_admin` |
| セッションの中身 | `<発行時刻>.<パスワード指紋>`。ログインのたびに値が変わる |
| 有効期限 | **サーバ側で検証**（発行から12時間）。Cookie の `Max-Age` に依存しない |
| 失効 | `ADMIN_PASSWORD` を変更すると既存セッションは全て無効になる |
| 総当たり対策 | 失敗が同一IPで10回／全体で100回を超えると15分間 429。上限到達後は記録も行わない |
| パスワード強度 | 12文字未満は「設定漏れ」として 503。弱い既定値のまま公開されるのを防ぐ |
| 未設定時 | `/admin` は 503 を返し、無認証で公開されることはない |

> 全体上限に達すると正規の管理者も一時的に待たされます（フェイルクローズ）。
> IP を変えながらの総当たりを止めるため、意図的にこの方針を採っています。

### その他のコマンド

| コマンド | 内容 |
|---|---|
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | `app.request()` によるルートテスト（73件） |
| `npm run build` | 型チェック + クライアント/Worker のビルド |
| `npm run preview` | ビルド成果物をローカルで確認 |

---

## 構成

```
src/
├─ shared/     # 前後で共有する Zod スキーマ・定数・DTO 型
├─ server/     # Hono（ルート / ミドルウェア / D1 クエリ）
└─ client/     # React SPA（hc RPC + TanStack Query）
```

### 画像を D1 に置くうえでの制約

| 制約 | 値 | 対応 |
|---|---|---|
| 1行あたり最大サイズ | 2,000,000 バイト | 受け入れ上限 1MB（`MAX_IMAGE_BYTES`） |
| DB容量（無料プラン） | 500 MB / DB | 長辺 1200px・WebP q0.8 に圧縮。投稿削除時に BLOB も物理削除 |
| 読み取り行数（無料プラン） | 500万行 / 日 | `/img` をエッジキャッシュに載せる |

目安として1枚 150KB 前後なので、**500MB でおよそ3,000枚**です。テスト用途なら十分ですが、
本格運用するなら R2 に移してください（`images.data` を `r2_key` に差し替えるだけで、
クライアント側の DTO と URL 形式は変わりません）。

リクエストの流れ:

```
/api/*  ─┐
/img/*  ─┴─► Worker (Hono)  ─► D1
その他   ───► Static Assets ─► index.html (SPA フォールバック)
```

---

## Hono を触ってみて分かったこと

このプロジェクトの主目的。良かった点と、実際に踏んだ落とし穴の両方。

### 良かった点

**1. Context の型伝播が素直**

`Hono<{ Bindings; Variables }>` に一度書けば、ミドルウェアがセットした値が
全ハンドラで型付きで取り出せる。`anonId` が `c.set('user', ...)` した後、
どのルートでも `c.get('user')` が `PublicUser` として解決される。
（`src/server/env.ts` / `src/server/middleware/anonId.ts`）

**2. RPC (`hc`) の型推論が実用レベル**

サーバのルート定義から、パス・パラメータ・JSON ボディ・レスポンスがすべて降ってくる。
特に良かったのは **`res.ok` でレスポンス union が絞り込まれる**こと:

```ts
const res = await api.posts[':id'].$get({ param: { id } })
if (!res.ok) throw await toError(res)   // ここで 400 の分岐が消える
const { post } = await res.json()       // post は完全に型付き
```

バリデーションエラー（400）の型も union に合流するので、
「エラーレスポンスの形」までクライアントから見える。

ルート10本程度では `tsc` の速度低下は体感できなかった（フルチェックで約3秒）。

**3. `app.request()` によるテストが軽い**

サーバを起動せず、`@cloudflare/vitest-pool-workers` 上で本物の D1 バインディングを
使ってルートを直接叩ける。30件のテストが約1秒で回る。
Cookie を保持する `Session` クラスを1つ書くだけで、複数ユーザーの権限テストが素直に書けた。

**4. `zValidator` の hook でエラー形式を統一できる**

`src/server/lib/validator.ts` のように hook で `c.json()` を返せば、
全ルートのバリデーションエラーを同じ `ApiError` 形に揃えられる。

---

### 踏んだ落とし穴

**1. `ClientResponse` は `Response` ではない**

`hc` が返すのは `ClientResponse` で、`Response` の `webSocket` / `cf` を持たない。
`function unwrap(res: Response)` のような共通ヘルパを書くと全箇所で型エラーになる。
引数を構造型（`{ status: number; json: () => Promise<unknown> }`）にして回避した。

**2. `zValidator('form')` は File を扱えない**

multipart の投稿ルートだけ手書き検証になった。結果として **hc 側にも入力型が生えない**ので、
アップロードだけは素の `fetch` + `FormData`。
RPC の恩恵が切れる境界がここにある。

**3. `parseBody({ all: true })` は同名フィールドが1件だと配列にならない**

`images` を1枚だけ送ると `File`、2枚以上で `File[]`。必ず正規化が必要。
（`c.req.formData().getAll()` なら常に配列なので、そちらの方が安全ではある）

**4. `c.executionCtx` は「例外を投げる getter」**

`c.executionCtx?.waitUntil(...)` では守れない。ExecutionContext が無い文脈
（`app.request()` に ctx を渡さない場合など）で throw する。
`src/server/lib/waitUntil.ts` で try/catch に包んだ。

**5. Cache API の Response はヘッダが immutable**

`caches.default.match()` の戻り値をそのまま返すと、下流の `secureHeaders()` が
ヘッダを触った瞬間に `TypeError: Can't modify immutable headers` で **500** になる。
必ず可変な複製を作って返すこと。ローカルの実機確認で初めて踏んだ類の問題で、
1回目のリクエストは通り2回目から落ちるので気づきにくい。
（`src/server/routes/images.ts`、回帰テストあり）

**6. `zValidator` の import 元を間違えても動いてしまう**

`@hono/zod-validator` から直接 import すると、hook を通らずデフォルトの
`{ success: false, error: ZodError }` 形式が返る。型エラーにはならないので、
テストで形式を検証していなければ気づけない（実際 `me.ts` で1箇所やらかしていた）。

---

### Cloudflare 側の注意点

**7. SPA + API を1つの Worker に載せるなら `run_worker_first` が必須**

`assets.not_found_handling: "single-page-application"` だけを設定すると、
静的資産に一致しない **すべて**のリクエストが `index.html` にフォールバックし、
`/api/*` が Worker に到達しない。

```jsonc
"assets": {
  "not_found_handling": "single-page-application",
  "run_worker_first": ["/api/*", "/img/*"]   // ← これが無いと API が死ぬ
}
```

**8. `@cloudflare/vitest-pool-workers` が v0.21 で API 刷新**

`defineWorkersConfig` は廃止され、Vite プラグイン `cloudflareTest()` になった。
vitest 4 系が必須（peer: `vitest@^4.1.0`）。古い版を入れると
`vm._setUnsafeEval is not a function` で起動すらしない。

**9. テストで `wrangler.jsonc` を読ませると `dist/client` の存在を要求される**

まだビルドしていないと `assets.directory does not exist` で落ちる。
`vitest.config.ts` ではテスト用バインディングを手で定義して回避した。

**10. tsconfig で `lib: DOM` と Workers ランタイム型が同居する**

クライアントとサーバを1つのプロジェクトで型チェックしているため、
DOM の `CacheStorage` が Workers 版を隠して `caches.default` が見えなくなる。
`src/server/workers.d.ts` で宣言マージして補った。

---

### D1 のみ構成に切り替えて分かったこと

当初は画像を R2 に置く設計だったが、R2 は無料枠内でもサブスクリプション登録
（＝支払い方法の登録）が必要なため、D1 の BLOB 列に移した。その過程で見えたこと。

**11. ストアが1つになると整合の設計が丸ごと消える**

R2 構成では「R2 に置く → D1 に書く → 失敗したら R2 を消す」という補償処理が必要で、
孤児オブジェクトという概念が常につきまとっていた。
D1 だけになったことで**書き込みが1回の `batch()` に収まり、本当に原子的**になった。
`waitUntil` による後始末も、Cron による GC 計画も不要になっている。

「安いから」ではなく「整合の設計が単純になるから」という理由で、
小規模なうちは単一ストアに寄せる価値がある、というのが実感。

**12. D1 の BLOB は `number[]` で返ることがある**

`ArrayBuffer` が返る前提で書くと、ローカルとリモートで挙動が分かれる
（[workers-sdk#8642](https://github.com/cloudflare/workers-sdk/issues/8642)）。
`toArrayBuffer()` で ArrayBuffer / TypedArray / number[] のどれでも受けるようにした。
これを誤ると **200 は返るのに画像だけ壊れる**という、ステータスコードでは検知できない
壊れ方をするので、テストではバイト列を原本と突き合わせている。

**13. 一覧クエリが BLOB 列を巻き込むと即死する**

`SELECT * FROM images WHERE post_id IN (...)` と書いてしまうと、
フィード1ページで 12件 × 4枚 × 200KB ≒ 10MB を D1 から読むことになる。
`data` 列に触るのは `db/images.ts` の1関数だけに閉じ、
「フィードのレスポンスに画像の実体が混入しないこと」をテストで固定した。

**14. キャッシュの意味づけが変わる**

R2 構成では `/img` のエッジキャッシュは主に転送量対策だった。
D1 構成では**キャッシュミスがそのまま D1 の行読み取り**（無料枠 500万行/日）になるので、
同じコードでも重要度が一段上がっている。
