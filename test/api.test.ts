import {
  env,
  createExecutionContext,
  waitOnExecutionContext,
  applyD1Migrations,
} from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import app from '../src/server/index'
import { MAX_IMAGE_BYTES } from '../src/shared/constants'
import type { Comment, Paginated, Post, PublicUser } from '../src/shared/types'

/** images テーブルの行数（画像の実体が消えたかの確認用） */
async function countImages(): Promise<number> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM images').first<{ n: number }>()
  return row?.n ?? 0
}

/**
 * app.request() を直接叩くルートテスト。
 * サーバを起動せず、workerd 上で本物の D1 / R2 バインディングを使って動く。
 */

/** Cookie を保持して同一ユーザーとして振る舞うセッション */
class Session {
  private cookie = ''

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    if (this.cookie) headers.set('cookie', this.cookie)

    const ctx = createExecutionContext()
    const res = await app.request(path, { ...init, headers }, env, ctx)
    await waitOnExecutionContext(ctx)

    const setCookie = res.headers.get('set-cookie')
    if (setCookie) this.cookie = setCookie.split(';')[0] ?? ''
    return res
  }

  async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await this.request(path, init)
    return (await res.json()) as T
  }

  postJson(path: string, body: unknown, method = 'POST') {
    return this.request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }
}

/** マジックナンバーだけ正しい擬似 PNG（sniffMime を通す） */
function fakePng(seed = 1, size = 64): File {
  const b = new Uint8Array(size)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  for (let i = 8; i < size; i++) b[i] = (i * seed) % 256
  return new File([b], `img-${seed}.png`, { type: 'image/png' })
}

function uploadBody(files: File[], caption = ''): FormData {
  const fd = new FormData()
  fd.set('caption', caption)
  fd.set('meta', JSON.stringify(files.map(() => ({ width: 800, height: 600 }))))
  for (const f of files) fd.append('images', f)
  return fd
}

async function createPost(s: Session, files: File[], caption = ''): Promise<Post> {
  const res = await s.request('/api/posts', { method: 'POST', body: uploadBody(files, caption) })
  expect(res.status).toBe(201)
  const { post } = (await res.json()) as { post: Post }
  return post
}

// --- 匿名ID ------------------------------------------------------------------

describe('匿名ID', () => {
  it('初回アクセスで Cookie を発行し、以降は同じユーザーになる', async () => {
    const s = new Session()

    const first = await s.request('/api/me')
    expect(first.status).toBe(200)
    expect(first.headers.get('set-cookie')).toContain('picview_uid=')

    const a = (await first.json()) as { user: PublicUser }
    const b = await s.json<{ user: PublicUser }>('/api/me')

    expect(a.user.id).toBe(b.user.id)
    expect(a.user.displayName.length).toBeGreaterThan(0)
  })

  it('Cookie を持たない別クライアントは別ユーザーになる', async () => {
    const a = await new Session().json<{ user: PublicUser }>('/api/me')
    const b = await new Session().json<{ user: PublicUser }>('/api/me')
    expect(a.user.id).not.toBe(b.user.id)
  })

  it('署名が壊れた Cookie は無視して再発行する', async () => {
    const ctx = createExecutionContext()
    const res = await app.request(
      '/api/me',
      { headers: { cookie: 'picview_uid=deadbeef.invalidsignature' } },
      env,
      ctx,
    )
    await waitOnExecutionContext(ctx)

    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie')).toContain('picview_uid=')
  })

  it('表示名を変更できる', async () => {
    const s = new Session()
    await s.request('/api/me')
    const res = await s.postJson('/api/me', { displayName: 'テスト太郎' }, 'PATCH')
    expect(res.status).toBe(200)
    const { user } = (await res.json()) as { user: PublicUser }
    expect(user.displayName).toBe('テスト太郎')
  })

  it('長すぎる表示名は 400 とフィールド別エラーを返す', async () => {
    const s = new Session()
    const res = await s.postJson('/api/me', { displayName: 'あ'.repeat(100) }, 'PATCH')
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { fields?: Record<string, string[]> } }
    expect(body.error.fields?.displayName?.length).toBeGreaterThan(0)
  })
})

// --- 投稿 --------------------------------------------------------------------

describe('投稿', () => {
  it('4枚まで投稿でき、フィードと詳細に反映される', async () => {
    const s = new Session()
    const files = [fakePng(1), fakePng(2), fakePng(3), fakePng(4)]
    const post = await createPost(s, files, '4枚テスト')

    expect(post.images).toHaveLength(4)
    expect(post.caption).toBe('4枚テスト')
    expect(post.isMine).toBe(true)
    // URL は /img/{imageId}.{ext} 形式で、画像IDは再利用されないので不変
    for (const img of post.images) {
      expect(img.url).toMatch(/^\/img\/i_[a-z0-9]+\.png$/)
    }
    expect(new Set(post.images.map((i) => i.url)).size).toBe(4)

    const feed = await s.json<Paginated<Post>>('/api/posts')
    expect(feed.items.some((p) => p.id === post.id)).toBe(true)

    const detail = await s.json<{ post: Post }>(`/api/posts/${post.id}`)
    expect(detail.post.id).toBe(post.id)
  })

  it('5枚以上は 400 で弾く', async () => {
    const s = new Session()
    const files = [fakePng(1), fakePng(2), fakePng(3), fakePng(4), fakePng(5)]
    const res = await s.request('/api/posts', { method: 'POST', body: uploadBody(files) })
    expect(res.status).toBe(400)
  })

  it('0枚は 400 で弾く', async () => {
    const s = new Session()
    const res = await s.request('/api/posts', { method: 'POST', body: uploadBody([]) })
    expect(res.status).toBe(400)
  })

  it('画像でないファイルはマジックナンバー検査で弾く', async () => {
    const s = new Session()
    // Content-Type は image/png と自己申告しているが中身はテキスト
    const fake = new File([new Uint8Array(64).fill(0x41)], 'evil.png', { type: 'image/png' })
    const res = await s.request('/api/posts', { method: 'POST', body: uploadBody([fake]) })
    expect(res.status).toBe(400)
  })

  it('1MB を超える画像は 413 で弾く（D1 の行サイズ上限対策）', async () => {
    const s = new Session()
    const big = fakePng(8, MAX_IMAGE_BYTES + 1024)
    const res = await s.request('/api/posts', { method: 'POST', body: uploadBody([big]) })
    expect(res.status).toBe(413)
  })

  it('検証に失敗した投稿は images 行を1件も残さない', async () => {
    const s = new Session()
    const before = await countImages()

    // 1枚目は正常、2枚目が不正 → 途中で失敗する。
    // D1 のみ構成では batch() の前に全検証が終わるので、
    // そもそも1行も書かれない（補償処理が要らない）。
    const bad = new File([new Uint8Array(64).fill(0x41)], 'evil.png', { type: 'image/png' })
    const res = await s.request('/api/posts', {
      method: 'POST',
      body: uploadBody([fakePng(9), bad]),
    })
    expect(res.status).toBe(400)
    expect(await countImages()).toBe(before)
  })

  it('アップロードした画像のバイト列が /img から欠けずに戻る', async () => {
    const s = new Session()
    const original = fakePng(11, 256)
    const originalBytes = new Uint8Array(await original.arrayBuffer())

    const post = await createPost(s, [original])
    const res = await s.request(post.images[0]!.url)

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toContain('immutable')
    expect(res.headers.get('etag')).toBeTruthy()

    // D1 は BLOB を number[] で返すことがある。正規化を誤ると
    // 「200 は返るが中身が壊れている」という形で失敗するので、バイト単位で比較する。
    const got = new Uint8Array(await res.arrayBuffer())
    expect(got.length).toBe(originalBytes.length)
    expect([...got]).toEqual([...originalBytes])
  })

  it('フィードのレスポンスに画像の実体が混入しない', async () => {
    const s = new Session()
    // 1枚 8KB の画像を3投稿ぶん作る（実体が混ざれば数十KBに膨らむ）
    for (let i = 0; i < 3; i++) await createPost(s, [fakePng(80 + i, 8192)])

    const res = await s.request('/api/posts')
    const text = await res.text()
    const parsed = JSON.parse(text) as Paginated<Post>

    expect(parsed.items.length).toBeGreaterThanOrEqual(3)
    // data 列を SELECT していれば 24KB 以上になるはず
    expect(text.length).toBeLessThan(4000)
    expect(text).not.toContain('"data"')
  })

  it('投稿を削除すると画像の実体も消える', async () => {
    const s = new Session()
    const post = await createPost(s, [fakePng(13), fakePng(14)])
    const url = post.images[0]!.url
    const before = await countImages()

    expect((await s.request(`/api/posts/${post.id}`, { method: 'DELETE' })).status).toBe(200)

    expect(await countImages()).toBe(before - 2)
    expect((await s.request(url)).status).toBe(404)
  })

  it('/img は繰り返し取得しても壊れず、If-None-Match に 304 を返す', async () => {
    const s = new Session()
    const post = await createPost(s, [fakePng(12)])
    const url = post.images[0]!.url

    // 1回目でエッジキャッシュに載り、2回目はキャッシュヒット経路を通る。
    // キャッシュ由来の Response はヘッダが immutable なので、
    // 複製せずに返すと secureHeaders() が 500 を起こす（回帰テスト）。
    const first = await s.request(url)
    expect(first.status).toBe(200)
    const etag = first.headers.get('etag')!

    const second = await s.request(url)
    expect(second.status).toBe(200)

    const conditional = await s.request(url, { headers: { 'if-none-match': etag } })
    expect(conditional.status).toBe(304)
  })

  it('/img は不正なIDを拒否する', async () => {
    const s = new Session()
    expect((await s.request('/img/../secret')).status).toBe(404)
    expect((await s.request('/img/other/x.png')).status).toBe(404)
    expect((await s.request('/img/p_notanimage.webp')).status).toBe(404)
    expect((await s.request('/img/i_doesnotexist.webp')).status).toBe(404)
  })

  it('キャプションは本人だけ編集できる', async () => {
    const owner = new Session()
    const other = new Session()
    const post = await createPost(owner, [fakePng(21)], 'もとの文')

    const denied = await other.postJson(`/api/posts/${post.id}`, { caption: '乗っ取り' }, 'PATCH')
    expect(denied.status).toBe(403)

    const ok = await owner.postJson(`/api/posts/${post.id}`, { caption: 'あとの文' }, 'PATCH')
    expect(ok.status).toBe(200)
    const { post: updated } = (await ok.json()) as { post: Post }
    expect(updated.caption).toBe('あとの文')
  })

  it('削除は本人だけ、削除後はフィードから消える', async () => {
    const owner = new Session()
    const other = new Session()
    const post = await createPost(owner, [fakePng(31)])

    expect((await other.request(`/api/posts/${post.id}`, { method: 'DELETE' })).status).toBe(403)
    expect((await owner.request(`/api/posts/${post.id}`, { method: 'DELETE' })).status).toBe(200)

    const feed = await owner.json<Paginated<Post>>('/api/posts')
    expect(feed.items.some((p) => p.id === post.id)).toBe(false)
    expect((await owner.request(`/api/posts/${post.id}`)).status).toBe(404)
  })

  it('カーソルページングが重複なく全件返す', async () => {
    const s = new Session()
    const created: string[] = []
    for (let i = 0; i < 3; i++) created.push((await createPost(s, [fakePng(40 + i)])).id)

    const page1 = await s.json<Paginated<Post>>('/api/posts?limit=2')
    expect(page1.items).toHaveLength(2)
    expect(page1.nextCursor).toBeTruthy()

    const page2 = await s.json<Paginated<Post>>(
      `/api/posts?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`,
    )

    const ids = [...page1.items, ...page2.items].map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length) // 重複なし
    for (const id of created) expect(ids).toContain(id)
  })
})

// --- リアクション ---------------------------------------------------------------

describe('リアクション', () => {
  it('同じ絵文字を二重に付けても件数は増えない（冪等）', async () => {
    const s = new Session()
    const post = await createPost(s, [fakePng(51)])

    const first = await s.postJson(
      `/api/posts/${post.id}/reactions`,
      { emoji: '👍', active: true },
      'PUT',
    )
    expect(first.status).toBe(200)

    await s.postJson(`/api/posts/${post.id}/reactions`, { emoji: '👍', active: true }, 'PUT')
    const third = await s.postJson(
      `/api/posts/${post.id}/reactions`,
      { emoji: '👍', active: true },
      'PUT',
    )

    const body = (await third.json()) as { reactions: Record<string, number>; myReactions: string[] }
    expect(body.reactions['👍']).toBe(1)
    expect(body.myReactions).toEqual(['👍'])
  })

  it('解除すると集計から消える', async () => {
    const s = new Session()
    const post = await createPost(s, [fakePng(52)])

    await s.postJson(`/api/posts/${post.id}/reactions`, { emoji: '❤️', active: true }, 'PUT')
    const off = await s.postJson(
      `/api/posts/${post.id}/reactions`,
      { emoji: '❤️', active: false },
      'PUT',
    )

    const body = (await off.json()) as { reactions: Record<string, number>; myReactions: string[] }
    expect(body.reactions['❤️']).toBeUndefined()
    expect(body.myReactions).toEqual([])
  })

  it('複数ユーザー・複数絵文字が独立して集計される', async () => {
    const a = new Session()
    const b = new Session()
    const post = await createPost(a, [fakePng(53)])

    await a.postJson(`/api/posts/${post.id}/reactions`, { emoji: '👍', active: true }, 'PUT')
    await b.postJson(`/api/posts/${post.id}/reactions`, { emoji: '👍', active: true }, 'PUT')
    const res = await b.postJson(
      `/api/posts/${post.id}/reactions`,
      { emoji: '🔥', active: true },
      'PUT',
    )

    const body = (await res.json()) as { reactions: Record<string, number>; myReactions: string[] }
    expect(body.reactions['👍']).toBe(2)
    expect(body.reactions['🔥']).toBe(1)
    expect(body.myReactions.sort()).toEqual(['👍', '🔥'].sort())
  })

  it('リストにない絵文字は 400 で弾く', async () => {
    const s = new Session()
    const post = await createPost(s, [fakePng(54)])
    const res = await s.postJson(
      `/api/posts/${post.id}/reactions`,
      { emoji: '💀', active: true },
      'PUT',
    )
    expect(res.status).toBe(400)
  })

  it('存在しない投稿には 404', async () => {
    const s = new Session()
    const res = await s.postJson('/api/posts/p_nonexistent/reactions', { emoji: '👍', active: true }, 'PUT')
    expect(res.status).toBe(404)
  })
})

// --- コメント -------------------------------------------------------------------

describe('コメント', () => {
  it('投稿・一覧・件数反映', async () => {
    const owner = new Session()
    const other = new Session()
    const post = await createPost(owner, [fakePng(61)])

    const res = await other.postJson(`/api/posts/${post.id}/comments`, { body: 'いい写真ですね' })
    expect(res.status).toBe(201)

    const list = await owner.json<{ items: Comment[] }>(`/api/posts/${post.id}/comments`)
    expect(list.items).toHaveLength(1)
    expect(list.items[0]!.body).toBe('いい写真ですね')
    expect(list.items[0]!.isMine).toBe(false) // owner から見ると他人のコメント

    const detail = await owner.json<{ post: Post }>(`/api/posts/${post.id}`)
    expect(detail.post.commentCount).toBe(1)
  })

  it('空コメントは 400 とフィールド別エラーを返す', async () => {
    const s = new Session()
    const post = await createPost(s, [fakePng(62)])
    const res = await s.postJson(`/api/posts/${post.id}/comments`, { body: '   ' })
    expect(res.status).toBe(400)

    // すべてのルートが同じ ApiError 形式を返すこと
    const err = (await res.json()) as { error: { message: string; fields?: Record<string, string[]> } }
    expect(err.error.message).toBe('入力内容を確認してください')
    expect(err.error.fields?.body?.length).toBeGreaterThan(0)
  })

  it('自分のコメントだけ削除できる', async () => {
    const a = new Session()
    const b = new Session()
    const post = await createPost(a, [fakePng(63)])

    const created = await b.postJson(`/api/posts/${post.id}/comments`, { body: 'b のコメント' })
    const { comment } = (await created.json()) as { comment: Comment }

    expect((await a.request(`/api/comments/${comment.id}`, { method: 'DELETE' })).status).toBe(403)
    expect((await b.request(`/api/comments/${comment.id}`, { method: 'DELETE' })).status).toBe(200)

    const list = await a.json<{ items: Comment[] }>(`/api/posts/${post.id}/comments`)
    expect(list.items).toHaveLength(0)
  })

  it('存在しない投稿へのコメントは 404', async () => {
    const s = new Session()
    const res = await s.postJson('/api/posts/p_nope/comments', { body: 'hi' })
    expect(res.status).toBe(404)
  })
})

// --- その他 ---------------------------------------------------------------------

describe('設定漏れの自己申告', () => {
  it('COOKIE_SECRET 未設定なら 503 と対処法を返す（原因不明の 500 にしない）', async () => {
    const ctx = createExecutionContext()
    // COOKIE_SECRET だけを外した env で叩く
    const brokenEnv = { ...env, COOKIE_SECRET: '' }
    const res = await app.request('/api/me', {}, brokenEnv, ctx)
    await waitOnExecutionContext(ctx)

    expect(res.status).toBe(503)
    const body = (await res.json()) as { error: { message: string } }
    expect(body.error.message).toContain('COOKIE_SECRET')
    expect(body.error.message).toContain('wrangler secret put')
  })

  it('テーブルが無ければ 503 とマイグレーション手順を返す', async () => {
    // このプールではテスト間でストレージが共有されるため、
    // 壊したスキーマは必ず finally で復元する。
    try {
      // 外部キーがあるので依存の深い順に落とす。
      // d1_migrations も消さないと、復元時に「適用済み」と判断されてしまう。
      for (const t of ['reactions', 'comments', 'images', 'posts', 'users', 'd1_migrations']) {
        await env.DB.prepare(`DROP TABLE IF EXISTS ${t}`).run()
      }

      const ctx = createExecutionContext()
      const res = await app.request('/api/me', {}, env, ctx)
      await waitOnExecutionContext(ctx)

      expect(res.status).toBe(503)
      const body = (await res.json()) as { error: { message: string } }
      expect(body.error.message).toContain('migrations apply')
    } finally {
      await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
    }
  })
})

describe('エラー処理', () => {
  it('未定義のエンドポイントは ApiError 形式の 404 を返す', async () => {
    const s = new Session()
    const res = await s.request('/api/unknown')
    expect(res.status).toBe(404)
    const body = (await res.json()) as { error: { message: string } }
    expect(typeof body.error.message).toBe('string')
  })

  it('レート制限を超えると 429', async () => {
    const s = new Session()
    // RATE_LIMIT.post = 10。11件目で弾かれる。
    for (let i = 0; i < 10; i++) await createPost(s, [fakePng(70 + i)])
    const res = await s.request('/api/posts', { method: 'POST', body: uploadBody([fakePng(99)]) })
    expect(res.status).toBe(429)
  })
})
