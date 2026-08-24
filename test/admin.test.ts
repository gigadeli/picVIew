import { env, createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import app from '../src/server/index'
import { issueAdminSession, verifyAdminSession } from '../src/server/lib/admin'
import { ADMIN_LOGIN_MAX_PER_IP, COOKIE_ADMIN_MAX_AGE } from '../src/shared/constants'
import type { AdminAction, AdminPostSummary, AdminUser, Paginated, Post } from '../src/shared/types'

/**
 * 管理画面（/admin）のルートテスト。
 *
 * api.test.ts と分けているのは、ログイン試行の記録が
 * 他のテストの結果に影響しないようにするため
 * （D1 のストレージはテストファイル単位で初期化される）。
 */

const ADMIN_PW = 'test-only-admin-password' // vitest.config.ts の bindings と一致させる
const SECRET = 'test-only-secret'

/** env を差し替えて叩けるリクエスタ（設定漏れやパスワード変更の検証用） */
async function adminReq(
  path: string,
  init: RequestInit = {},
  overrideEnv: Record<string, unknown> = {},
): Promise<Response> {
  const ctx = createExecutionContext()
  const res = await app.request(path, init, { ...env, ...overrideEnv }, ctx)
  await waitOnExecutionContext(ctx)
  return res
}

/** ログインして Cookie 文字列を得る。ip を変えると試行回数の集計も分かれる */
async function adminLogin(
  password = ADMIN_PW,
  ip = '203.0.113.10',
  overrideEnv: Record<string, unknown> = {},
): Promise<{ res: Response; cookie: string }> {
  const res = await adminReq(
    '/api/admin/login',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
      body: JSON.stringify({ password }),
    },
    overrideEnv,
  )
  const setCookie = res.headers.get('set-cookie') ?? ''
  return { res, cookie: setCookie.split(';')[0] ?? '' }
}

/** 試行記録をリセットする。テスト間でストレージが共有されるため必須 */
async function clearLoginAttempts(): Promise<void> {
  await env.DB.prepare('DELETE FROM admin_login_attempts').run()
}

/** マジックナンバーだけ正しい擬似 PNG */
function fakePng(seed = 1, size = 64): File {
  const b = new Uint8Array(size)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  for (let i = 8; i < size; i++) b[i] = (i * seed) % 256
  return new File([b], `img-${seed}.png`, { type: 'image/png' })
}

/** Cookie を保持する一般ユーザーのセッション */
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
}

async function createPost(s: Session, files: File[], caption = '', headers: Record<string, string> = {}): Promise<Post> {
  const fd = new FormData()
  fd.set('caption', caption)
  fd.set('meta', JSON.stringify(files.map(() => ({ width: 800, height: 600 }))))
  for (const f of files) fd.append('images', f)

  const res = await s.request('/api/posts', { method: 'POST', body: fd, headers })
  expect(res.status).toBe(201)
  const { post } = (await res.json()) as { post: Post }
  return post
}

// --- 認可 ---------------------------------------------------------------------

describe('管理画面: 認可', () => {
  it('未認証では管理APIがすべて 401', async () => {
    for (const path of ['/api/admin/posts', '/api/admin/users', '/api/admin/actions']) {
      const res = await adminReq(path)
      expect(res.status, path).toBe(401)
    }
    const del = await adminReq('/api/admin/posts/p_dummy', { method: 'DELETE' })
    expect(del.status).toBe(401)
  })

  it('偽造した Cookie では通らない（署名検証）', async () => {
    const res = await adminReq('/api/admin/users', {
      headers: { cookie: 'picview_admin=999999999999.deadbeefdeadbeef.bogussignature' },
    })
    expect(res.status).toBe(401)
  })

  it('正しいパスワードでログインすると管理APIに通る', async () => {
    await clearLoginAttempts()
    const { res, cookie } = await adminLogin()
    expect(res.status).toBe(200)
    expect(cookie).toContain('picview_admin=')

    const posts = await adminReq('/api/admin/posts', { headers: { cookie } })
    expect(posts.status).toBe(200)
  })

  it('誤ったパスワードは 401', async () => {
    await clearLoginAttempts()
    const { res } = await adminLogin('wrong-password-xx')
    expect(res.status).toBe(401)
  })

  it('/session はログイン状態を 200 で返す', async () => {
    await clearLoginAttempts()
    const anon = await adminReq('/api/admin/session')
    expect(anon.status).toBe(200)
    expect(await anon.json()).toEqual({ authenticated: false })

    const { cookie } = await adminLogin()
    const authed = await adminReq('/api/admin/session', { headers: { cookie } })
    expect(await authed.json()).toEqual({ authenticated: true })
  })
})

// --- 総当たり対策 -------------------------------------------------------------

describe('管理画面: 総当たり対策', () => {
  it('同一IPからの失敗が続くと 429 になる', async () => {
    await clearLoginAttempts()
    const ip = '198.51.100.66'

    for (let i = 0; i < ADMIN_LOGIN_MAX_PER_IP; i++) {
      const { res } = await adminLogin(`bad-guess-${i}`, ip)
      expect(res.status, `試行${i + 1}回目`).toBe(401)
    }

    // 上限到達後は、正しいパスワードであっても弾く
    const { res } = await adminLogin(ADMIN_PW, ip)
    expect(res.status).toBe(429)
  })

  it('上限到達後は試行を記録しない（書き込み枠を消費させない）', async () => {
    await clearLoginAttempts()
    const ip = '198.51.100.67'
    for (let i = 0; i < ADMIN_LOGIN_MAX_PER_IP; i++) await adminLogin(`bad-${i}`, ip)

    const countRows = async () =>
      (await env.DB.prepare('SELECT COUNT(*) AS n FROM admin_login_attempts').first<{ n: number }>())
        ?.n ?? 0

    const before = await countRows()
    for (let i = 0; i < 5; i++) await adminLogin(`bad-more-${i}`, ip)
    expect(await countRows()).toBe(before)
  })

  it('別IPは巻き込まれない（IP単位で数える）', async () => {
    await clearLoginAttempts()
    for (let i = 0; i < ADMIN_LOGIN_MAX_PER_IP; i++) {
      await adminLogin(`bad-${i}`, '198.51.100.68')
    }
    const { res } = await adminLogin(ADMIN_PW, '198.51.100.69')
    expect(res.status).toBe(200)
  })
})

// --- セッションの有効期限・失効 -----------------------------------------------

describe('管理画面: セッションの有効期限と失効', () => {
  it('発行から COOKIE_ADMIN_MAX_AGE を過ぎたセッションはサーバ側で無効', async () => {
    const value = await issueAdminSession(ADMIN_PW, SECRET)
    expect(await verifyAdminSession(value, ADMIN_PW, SECRET)).toBe(true)

    // Cookie の Max-Age はブラウザ側の掃除でしかない。
    // 期限切れの値を送りつけられてもサーバが拒否できること
    const later = Date.now() + COOKIE_ADMIN_MAX_AGE * 1000 + 1000
    expect(await verifyAdminSession(value, ADMIN_PW, SECRET, later)).toBe(false)
  })

  it('未来の発行時刻を名乗るセッションは拒否する', async () => {
    const value = await issueAdminSession(ADMIN_PW, SECRET)
    const past = Date.now() - 10 * 60 * 1000
    expect(await verifyAdminSession(value, ADMIN_PW, SECRET, past)).toBe(false)
  })

  it('ADMIN_PASSWORD を変更すると既存セッションが失効する', async () => {
    await clearLoginAttempts()
    const { cookie } = await adminLogin()
    expect((await adminReq('/api/admin/users', { headers: { cookie } })).status).toBe(200)

    const res = await adminReq(
      '/api/admin/users',
      { headers: { cookie } },
      { ADMIN_PASSWORD: 'rotated-admin-password' },
    )
    expect(res.status).toBe(401)
  })

  it('ログインのたびにセッション値が変わる（固定のベアラにしない）', async () => {
    await clearLoginAttempts()
    const a = await adminLogin()
    await new Promise((r) => setTimeout(r, 2))
    const b = await adminLogin()
    expect(a.cookie).not.toBe(b.cookie)
  })
})

// --- 設定漏れ -----------------------------------------------------------------

describe('管理画面: 設定漏れの自己申告', () => {
  it('ADMIN_PASSWORD 未設定なら 503 と対処法を返す', async () => {
    const res = await adminReq('/api/admin/session', {}, { ADMIN_PASSWORD: '' })
    expect(res.status).toBe(503)
    const body = (await res.json()) as { error: { message: string } }
    expect(body.error.message).toContain('ADMIN_PASSWORD')
    expect(body.error.message).toContain('wrangler secret put')
  })

  it('ADMIN_PASSWORD が短すぎるなら 503（弱い既定値のまま公開させない）', async () => {
    const res = await adminReq('/api/admin/session', {}, { ADMIN_PASSWORD: 'short' })
    expect(res.status).toBe(503)
    const body = (await res.json()) as { error: { message: string } }
    expect(body.error.message).toContain('ADMIN_PASSWORD')
  })
})

// --- 投稿の閲覧・削除・監査ログ -----------------------------------------------

describe('管理画面: 投稿の閲覧と削除', () => {
  it('削除済みも含めた全投稿を返し、削除は監査ログに内容ごと残る', async () => {
    await clearLoginAttempts()
    const s = new Session()
    const post = await createPost(s, [fakePng(210), fakePng(211)], '管理テスト用')
    await s.request(`/api/posts/${post.id}/comments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body: '消える予定のコメント' }),
    })

    const { cookie } = await adminLogin()

    const listed = (await (
      await adminReq('/api/admin/posts', { headers: { cookie } })
    ).json()) as Paginated<AdminPostSummary>
    const found = listed.items.find((p) => p.id === post.id)
    expect(found).toBeDefined()
    expect(found?.deletedAt).toBeNull()
    expect(found?.imageCount).toBe(2)
    expect(found?.commentCount).toBe(1)
    expect(found?.thumbUrl).toContain('/img/')

    // 他人の投稿でも管理者は削除できる
    const del = await adminReq(`/api/admin/posts/${post.id}`, {
      method: 'DELETE',
      headers: { cookie },
    })
    expect(del.status).toBe(200)

    // 一覧には削除済みとして残る
    const after = (await (
      await adminReq('/api/admin/posts', { headers: { cookie } })
    ).json()) as Paginated<AdminPostSummary>
    expect(after.items.find((p) => p.id === post.id)?.deletedAt).toBeGreaterThan(0)

    // 監査ログに、消える前の内容が残っている
    const actions = (await (
      await adminReq('/api/admin/actions', { headers: { cookie } })
    ).json()) as Paginated<AdminAction>
    const entry = actions.items.find((a) => a.targetId === post.id)
    expect(entry?.action).toBe('delete_post')
    expect(entry?.snapshot).toBeTruthy()

    const snapshot = JSON.parse(entry!.snapshot!) as {
      post: { caption: string }
      images: unknown[]
      comments: { body: string }[]
    }
    expect(snapshot.post.caption).toBe('管理テスト用')
    expect(snapshot.images).toHaveLength(2)
    expect(snapshot.comments[0]?.body).toBe('消える予定のコメント')
  })

  it('存在しない・削除済みの投稿の削除は 404', async () => {
    await clearLoginAttempts()
    const { cookie } = await adminLogin()
    const res = await adminReq('/api/admin/posts/p_does_not_exist', {
      method: 'DELETE',
      headers: { cookie },
    })
    expect(res.status).toBe(404)
  })
})

// --- ユーザー情報 -------------------------------------------------------------

describe('管理画面: ユーザー情報', () => {
  it('接続元・端末を含む記録済みの全項目を返す', async () => {
    await clearLoginAttempts()
    const s = new Session()
    await createPost(s, [fakePng(220)], '', {
      'cf-connecting-ip': '203.0.113.221',
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    })

    const { cookie } = await adminLogin()
    const page = (await (
      await adminReq('/api/admin/users', { headers: { cookie } })
    ).json()) as Paginated<AdminUser>

    const user = page.items.find((u) => u.ip === '203.0.113.221')
    expect(user).toBeDefined()
    // 「ユーザーの情報がすべて見られる」ことが要件なので、欠けが無いことを確認する
    expect(user?.ipHash).toBeTruthy()
    expect(user?.ua).toContain('Mozilla/5.0')
    expect(user?.os).toBeTruthy()
    expect(user?.browser).toContain('Chrome')
    expect(user?.device).toBe('desktop')
    expect(typeof user?.touchCount).toBe('number')
    expect(user?.postCount).toBe(1)
  })

  it('個人情報を含む応答はキャッシュさせない', async () => {
    await clearLoginAttempts()
    const { cookie } = await adminLogin()
    const res = await adminReq('/api/admin/users', { headers: { cookie } })
    expect(res.headers.get('cache-control')).toContain('no-store')
  })
})
