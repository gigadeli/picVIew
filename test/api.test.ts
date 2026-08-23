import {
  env,
  createExecutionContext,
  waitOnExecutionContext,
  applyD1Migrations,
} from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import app from '../src/server/index'
import { MAX_IMAGE_BYTES, RATE_LIMIT } from '../src/shared/constants'
import type { Comment, Paginated, Post, PublicUser } from '../src/shared/types'

async function countUsers(): Promise<number> {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>()
  return row?.n ?? 0
}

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
  it('読み取りだけでは匿名IDを発行しない（GET で users を増やさない）', async () => {
    const before = await countUsers()
    const s = new Session()

    const first = await s.request('/api/me')
    expect(first.status).toBe(200)
    expect(first.headers.get('set-cookie')).toBeNull()

    const body = (await first.json()) as { user: PublicUser | null }
    expect(body.user).toBeNull()

    // フィードも詳細も匿名で読める
    expect((await s.request('/api/posts')).status).toBe(200)

    expect(await countUsers()).toBe(before)
  })

  it('最初の書き込みで匿名IDが発行され、以降は同じユーザーになる', async () => {
    const s = new Session()
    const post = await createPost(s, [fakePng(200)])
    expect(post.author.displayName.length).toBeGreaterThan(0)

    const me = await s.json<{ user: PublicUser }>('/api/me')
    expect(me.user.id).toBe(post.author.id)
  })

  it('Cookie を持たない別クライアントは別ユーザーになる', async () => {
    const a = await createPost(new Session(), [fakePng(201)])
    const b = await createPost(new Session(), [fakePng(202)])
    expect(a.author.id).not.toBe(b.author.id)
  })

  it('署名が壊れた Cookie は無視される（なりすませない）', async () => {
    const ctx = createExecutionContext()
    const res = await app.request(
      '/api/me',
      { headers: { cookie: 'picview_uid=deadbeef.invalidsignature' } },
      env,
      ctx,
    )
    await waitOnExecutionContext(ctx)

    expect(res.status).toBe(200)
    const body = (await res.json()) as { user: PublicUser | null }
    expect(body.user).toBeNull()
  })

  it('表示名を変更できる', async () => {
    const s = new Session()
    await createPost(s, [fakePng(203)])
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
    expect(res.headers.get('cache-control')).toContain('max-age')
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
    // 多段パス・投稿IDの流用・存在しないID・許可外拡張子はすべて 404
    expect((await s.request('/img/other/x.png')).status).toBe(404)
    expect((await s.request('/img/p_notanimage.webp')).status).toBe(404)
    expect((await s.request('/img/i_doesnotexist.webp')).status).toBe(404)
    expect((await s.request('/img/i_abc.exe')).status).toBe(404)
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

// --- 接続元の記録 --------------------------------------------------------------

describe('接続元の記録', () => {
  type Tracked = {
    last_ip: string | null
    last_ip_hash: string | null
    last_device: string | null
    last_os: string | null
    last_browser: string | null
    last_model: string | null
    last_ua: string | null
    last_seen_at: number | null
    touch_count: number
  }

  async function tracked(userId: string): Promise<Tracked> {
    const row = await env.DB.prepare(
      `SELECT last_ip, last_ip_hash, last_device, last_os,
              last_browser, last_model, last_ua, last_seen_at, touch_count
         FROM users WHERE id = ?`,
    )
      .bind(userId)
      .first<Tracked>()
    if (!row) throw new Error('user not found')
    return row
  }

  /**
   * 匿名IDは書き込みでしか発行されないので、投稿して発行させる。
   * 返す cookie で以降は同一ユーザーとして振る舞える。
   */
  let seed = 600
  async function signup(headers: Record<string, string>) {
    const s = new Session()
    const res = await s.request('/api/posts', {
      method: 'POST',
      headers,
      body: uploadBody([fakePng(seed++)]),
    })
    expect(res.status).toBe(201)
    const { post } = (await res.json()) as { post: Post }
    return { id: post.author.id, session: s }
  }

  it('発行時に IP・地理・端末・ブラウザを記録する', async () => {
    const { id } = await signup({
      'cf-connecting-ip': '203.0.113.42',
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    })

    const t = await tracked(id)
    expect(t.last_ip).toBe('203.0.113.42')
    expect(t.last_ip_hash).toMatch(/^[0-9a-f]{16}$/)
    expect(t.last_ip_hash).not.toBe('203.0.113.42')
    expect(t.last_device).toBe('desktop')
    expect(t.last_os).toBe('Windows 10/11')
    expect(t.last_browser).toBe('Chrome 120')
    expect(t.last_ua).toContain('Chrome/120')
    expect(t.last_seen_at).toBeGreaterThan(0)
    expect(t.touch_count).toBe(1)
  })

  it('iPhone の UA からモバイルと iOS を判定する', async () => {
    const { id } = await signup({
      'cf-connecting-ip': '198.51.100.7',
      'user-agent':
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    })
    const t = await tracked(id)
    expect(t.last_device).toBe('mobile')
    expect(t.last_os).toBe('iOS 17.5')
    expect(t.last_browser).toBe('Safari 17')
  })

  it('Android タブレットを tablet として判定する（Mobile を含まない）', async () => {
    const { id } = await signup({
      'user-agent':
        'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    })
    expect((await tracked(id)).last_device).toBe('tablet')
  })

  it('Client Hints があれば UA 文字列より優先し、機種名も記録する', async () => {
    const { id } = await signup({
      'cf-connecting-ip': '203.0.113.9',
      // UA は Windows の Chrome を名乗っているが、Client Hints は Android の Edge
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'sec-ch-ua': '"Not?A_Brand";v="8", "Chromium";v="121", "Microsoft Edge";v="121"',
      'sec-ch-ua-mobile': '?1',
      'sec-ch-ua-platform': '"Android"',
      'sec-ch-ua-platform-version': '"14.0.0"',
      'sec-ch-ua-model': '"Pixel 8"',
    })

    const t = await tracked(id)
    expect(t.last_browser).toBe('Microsoft Edge 121')
    expect(t.last_os).toBe('Android 14.0')
    expect(t.last_device).toBe('mobile')
    expect(t.last_model).toBe('Pixel 8')
  })

  it('同じ IP は同じハッシュ、違う IP は違うハッシュになる', async () => {
    const a = await signup({ 'cf-connecting-ip': '203.0.113.77', 'user-agent': 'a' })
    const b = await signup({ 'cf-connecting-ip': '203.0.113.77', 'user-agent': 'b' })
    const c = await signup({ 'cf-connecting-ip': '203.0.113.78', 'user-agent': 'a' })

    const [ta, tb, tc] = [await tracked(a.id), await tracked(b.id), await tracked(c.id)]
    expect(ta.last_ip_hash).toBe(tb.last_ip_hash)
    expect(ta.last_ip_hash).not.toBe(tc.last_ip_hash)
  })

  it('接続元の情報を API レスポンスに漏らさない', async () => {
    const owner = await signup({
      'cf-connecting-ip': '203.0.113.200',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0 Safari/537.36',
    })

    // 別人としてフィード・詳細・自分情報を覗く
    const other = new Session()
    const feed = await other.request('/api/posts')
    const meRes = await other.request('/api/me')
    const bodies = [await feed.text(), await meRes.text()].join('\n')

    expect(owner.id.length).toBeGreaterThan(0)
    for (const leak of ['203.0.113.200', 'Windows', 'Chrome', 'last_ip', 'Mozilla']) {
      expect(bodies).not.toContain(leak)
    }
  })
})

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

      // /api/me は Cookie が無ければ DB に触らないので、一覧で確かめる
      const ctx = createExecutionContext()
      const res = await app.request('/api/posts', {}, env, ctx)
      await waitOnExecutionContext(ctx)

      expect(res.status).toBe(503)
      const body = (await res.json()) as { error: { message: string } }
      expect(body.error.message).toContain('db:migrate:remote')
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

// --- レビュー指摘の回帰テスト -------------------------------------------------

describe('回帰: 削除の実効性', () => {
  it('投稿を削除したらキャッシュ済みの画像も配信されなくなる', async () => {
    const s = new Session()
    const post = await createPost(s, [fakePng(300)])
    const url = post.images[0]!.url

    // 先にエッジキャッシュへ載せる
    expect((await s.request(url)).status).toBe(200)

    expect((await s.request(`/api/posts/${post.id}`, { method: 'DELETE' })).status).toBe(200)

    // 以前は immutable + 1年キャッシュのせいで 200 が返り続けていた
    expect((await s.request(url)).status).toBe(404)
  })

  it('削除した投稿のコメントは読めない', async () => {
    const owner = new Session()
    const other = new Session()
    const post = await createPost(owner, [fakePng(301)])
    await other.postJson(`/api/posts/${post.id}/comments`, { body: '秘密のコメント' })

    await owner.request(`/api/posts/${post.id}`, { method: 'DELETE' })

    const res = await other.request(`/api/posts/${post.id}/comments`)
    expect(res.status).toBe(404)
    expect(await res.text()).not.toContain('秘密のコメント')
  })

  it('画像のキャッシュキーは拡張子とクエリを無視した正規形になる', async () => {
    const s = new Session()
    const post = await createPost(s, [fakePng(302)])
    const id = post.images[0]!.id

    // 許可された拡張子は同じ実体を返す
    expect((await s.request(`/img/${id}`)).status).toBe(200)
    expect((await s.request(`/img/${id}.webp`)).status).toBe(200)

    // 許可外の拡張子はキャッシュキーを増やさせないため 404
    expect((await s.request(`/img/${id}.zzz`)).status).toBe(404)
    expect((await s.request(`/img/${id}.png.zzz`)).status).toBe(404)

    // 削除するとクエリ違いでも取れない（正規形で purge できている）
    await s.request(`/api/posts/${post.id}`, { method: 'DELETE' })
    expect((await s.request(`/img/${id}.png?x=1`)).status).toBe(404)
  })

  it('画像は immutable を付けず、期限付きでキャッシュする', async () => {
    const s = new Session()
    const post = await createPost(s, [fakePng(303)])
    const cc = (await s.request(post.images[0]!.url)).headers.get('cache-control') ?? ''
    expect(cc).not.toContain('immutable')
    expect(cc).toMatch(/max-age=\d+/)
  })
})

describe('回帰: レート制限の回避', () => {
  it('Cookie を捨てても同一IPなら投稿数が頭打ちになる', async () => {
    let created = 0
    for (let i = 0; i < 40; i++) {
      const fresh = new Session() // 毎回 Cookie なし = 毎回別ユーザー
      const res = await fresh.request('/api/posts', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '203.0.113.240' },
        body: uploadBody([fakePng(400 + i)]),
      })
      if (res.status === 201) created++
    }
    // 以前はユーザー単位しか見ていなかったので 40/40 通っていた
    expect(created).toBeLessThan(40)
    expect(created).toBeGreaterThan(0)
  })

  it('リアクションのレート制限が配線されている', async () => {
    const s = new Session()
    const post = await createPost(s, [fakePng(450)])
    const uid = post.author.id
    const now = Date.now()

    // 上限まで埋める。reactions は (post_id,user_id,emoji) が主キーなので
    // 件数を稼ぐには投稿側も増やす必要がある（FK もあるため実在させる）。
    // バインド変数は1クエリ100個までなので、テスト専用にリテラルで組み立てる。
    const n = RATE_LIMIT.reaction + 1
    const postRows = Array.from({ length: n }, (_, i) =>
      `('pad_${i}','${uid}','',${now})`,
    ).join(',')
    const reactionRows = Array.from({ length: n }, (_, i) =>
      `('pad_${i}','${uid}','🔥',${now})`,
    ).join(',')

    await env.DB.prepare(
      `INSERT INTO posts (id, author_id, caption, created_at) VALUES ${postRows}`,
    ).run()
    await env.DB.prepare(
      `INSERT INTO reactions (post_id, user_id, emoji, created_at) VALUES ${reactionRows}`,
    ).run()

    const res = await s.postJson(`/api/posts/${post.id}/reactions`, { emoji: '👍', active: true }, 'PUT')
    expect(res.status).toBe(429)
  })
})

describe('回帰: 接続元の記録', () => {
  async function trackedOf(userId: string) {
    return await env.DB.prepare(
      'SELECT last_ip, last_os, last_device, last_browser, last_model, touch_count FROM users WHERE id = ?',
    ).bind(userId).first<Record<string, string | number | null>>()
  }
  async function authorWith(headers: Record<string, string>) {
    const s = new Session()
    const res = await s.request('/api/posts', {
      method: 'POST',
      headers,
      body: uploadBody([fakePng(Math.floor(Math.random() * 1e6))]),
    })
    expect(res.status).toBe(201)
    const { post } = (await res.json()) as { post: Post }
    return { id: post.author.id, session: s }
  }

  it('Windows 8.1 を Windows 10 と誤判定しない', async () => {
    const { id } = await authorWith({
      'sec-ch-ua': '"Google Chrome";v="126"',
      'sec-ch-ua-platform': '"Windows"',
      'sec-ch-ua-platform-version': '"0.3.0"',
      'sec-ch-ua-mobile': '?0',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36',
    })
    expect((await trackedOf(id))?.last_os).toBe('Windows 8.1')
  })

  it('Windows 11 を判別する', async () => {
    const { id } = await authorWith({
      'sec-ch-ua': '"Google Chrome";v="126"',
      'sec-ch-ua-platform': '"Windows"',
      'sec-ch-ua-platform-version': '"15.0.0"',
      'sec-ch-ua-mobile': '?0',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36',
    })
    expect((await trackedOf(id))?.last_os).toBe('Windows 11')
  })

  it('iOS 版 Opera とレガシー Edge を Safari/Chrome と誤判定しない', async () => {
    const opera = await authorWith({
      'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 OPT/4.5.2 Mobile/15E148 Safari/604.1',
    })
    expect(String((await trackedOf(opera.id))?.last_browser)).toContain('Opera')

    const edge = await authorWith({
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/64.0.3282.140 Safari/537.36 Edge/18.17763',
    })
    expect(String((await trackedOf(edge.id))?.last_browser)).toContain('Edge')
  })

  it('Client Hints の ?1 を UA の Tablet 判定で上書きしない', async () => {
    const { id } = await authorWith({
      'sec-ch-ua': '"Chromium";v="126"',
      'sec-ch-ua-mobile': '?1',
      'sec-ch-ua-platform': '"Android"',
      'user-agent': 'Mozilla/5.0 (Linux; Android 9; AFTKA) AppleWebKit/537.36 Chrome/70 Mobile Safari/537.36 Silk/70.3.13',
    })
    expect((await trackedOf(id))?.last_device).toBe('mobile')
  })

  it('クローラを desktop に混ぜない', async () => {
    const { id } = await authorWith({
      'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    })
    expect((await trackedOf(id))?.last_device).toBe('bot')
  })

  it('長すぎるヘッダは切り詰めて保存する', async () => {
    const big = 'A'.repeat(8000)
    const { id } = await authorWith({
      'sec-ch-ua': `"${big}";v="1"`,
      'sec-ch-ua-model': `"${big}"`,
      'sec-ch-ua-platform': '"Android"',
      'sec-ch-ua-mobile': '?1',
      'user-agent': big,
    })
    const t = await trackedOf(id)
    expect(String(t?.last_browser).length).toBeLessThanOrEqual(64)
    expect(String(t?.last_model).length).toBeLessThanOrEqual(64)
  })

  it('x-real-ip を信用しない（詐称できない）', async () => {
    const { id } = await authorWith({ 'x-real-ip': '10.0.0.1', 'user-agent': 'x' })
    expect((await trackedOf(id))?.last_ip).toBeNull()
  })

  it('接続元が揺れても1分より短い間隔では書き込まない', async () => {
    const s = new Session()
    const post = await createPost(s, [fakePng(500)])
    const before = (await trackedOf(post.author.id))?.touch_count

    // IP と UA を毎回変えても、ハードフロアがあるので書き込みは増えない
    for (let i = 0; i < 5; i++) {
      await s.request('/api/posts', {
        headers: { 'cf-connecting-ip': `198.51.100.${i}`, 'user-agent': `ua-${i}` },
      })
    }
    expect((await trackedOf(post.author.id))?.touch_count).toBe(before)
  })
})

describe('回帰: 静的資産と Client Hints', () => {
  it('index.html に Accept-CH が付く（機種名が届く前提条件）', async () => {
    const ctx = createExecutionContext()
    const res = await app.request('/', { headers: { accept: 'text/html' } }, env, ctx)
    await waitOnExecutionContext(ctx)

    // ASSETS バインディングはテスト環境に無いので、
    // 「/api/* の JSON 404 ではなく資産経路へ落ちる」ことだけ確認する
    expect(res.status).not.toBe(404)
  })

  it('未定義の API パスは JSON の 404 を返す', async () => {
    const s = new Session()
    const res = await s.request('/api/unknown')
    expect(res.status).toBe(404)
    expect(res.headers.get('content-type')).toContain('application/json')
  })
})
