import type { Context } from 'hono'
import { MAX_TRACKING_FIELD_LENGTH, MAX_UA_LENGTH } from '../../shared/constants'
import type { Env } from '../env'

/**
 * 接続元の情報を取り出す。
 *
 * 優先順位は Client Hints > User-Agent 文字列。
 * UA 文字列は Chrome の UA Reduction で細かい値が丸められていく方向なので、
 * `sec-ch-ua-*` が来ていればそちらを正とする。
 * 地理情報は Cloudflare が `request.cf` に載せてくれるものをそのまま使う。
 *
 * ここで扱う値は **すべてクライアントが自由に詐称できる**。
 * 正しさは保証できないので、少なくとも長さだけは必ず制限して保存する。
 */

export type Device = 'desktop' | 'mobile' | 'tablet' | 'bot'

export type ClientInfo = {
  ip: string | null
  ipHash: string | null
  country: string | null
  region: string | null
  city: string | null
  timezone: string | null
  asn: string | null
  device: Device | null
  os: string | null
  browser: string | null
  model: string | null
  ua: string | null
}

/** 追跡列は全部クライアント任意の文字列なので、保存前に必ず切る */
function cap(v: string | null, max = MAX_TRACKING_FIELD_LENGTH): string | null {
  if (v === null) return null
  const s = v.trim()
  if (s.length === 0) return null
  // slice はサロゲートペアを割りうる。壊れた文字は D1 で往復せず、
  // shouldTouch の比較が永久に不一致になるため、正しい境界で切る。
  return [...s].slice(0, max).join('')
}

/** `"Chromium";v="120", "Not?A_Brand";v="8"` のような値から実ブランドを拾う */
function parseUaBrands(header: string | undefined): { brand: string; version: string } | null {
  if (!header) return null

  const entries: { brand: string; version: string }[] = []
  // エスケープ (\" \\) を含む Structured Field String に対応する
  const re = /"((?:[^"\\]|\\.)*)";\s*v="((?:[^"\\]|\\.)*)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(header)) !== null) {
    const unescape = (s: string) => s.replace(/\\(.)/g, '$1')
    entries.push({ brand: unescape(m[1]!), version: unescape(m[2]!) })
  }

  // "Not)A;Brand" 系の GREASE を落とす。記号の入れ方はブラウザごとに違う
  const real = entries.filter((e) => !/not[^a-z]*a[^a-z]*brand/i.test(e.brand))
  if (real.length === 0) return null

  // Chromium 自体より、Chrome / Edge / Opera など固有ブランドを優先する
  return real.find((e) => !/^chromium$/i.test(e.brand)) ?? real[0]!
}

/** 明らかなクローラを判定する。desktop に混ぜると統計が歪む */
function isBot(ua: string): boolean {
  return /bot\b|crawler|spider|crawling|slurp|facebookexternalhit|bingpreview|headlesschrome|python-requests|curl\/|wget\//i.test(
    ua,
  )
}

/** UA 文字列からブラウザ名とメジャーバージョンを推定する（Client Hints が無い場合） */
function browserFromUa(ua: string): string | null {
  const pick = (re: RegExp, name: string): string | null => {
    const m = ua.match(re)
    return m ? `${name} ${m[1]!.split('.')[0]}` : null
  }

  // 判定順が重要。Edge / Opera は Chrome を名乗るので先に見る。
  // Edg/ (Chromium版) と Edge/ (レガシー) と EdgiOS/ EdgA/ をすべて拾う。
  const byBrand =
    pick(/Edg(?:iOS|A|e)?\/([\d.]+)/, 'Edge') ??
    pick(/OPR\/([\d.]+)/, 'Opera') ??
    pick(/OPT\/([\d.]+)/, 'Opera') ?? // iOS 版 Opera
    pick(/SamsungBrowser\/([\d.]+)/, 'Samsung Internet') ??
    pick(/YaBrowser\/([\d.]+)/, 'Yandex') ??
    pick(/Firefox\/([\d.]+)/, 'Firefox') ??
    pick(/FxiOS\/([\d.]+)/, 'Firefox') ??
    pick(/CriOS\/([\d.]+)/, 'Chrome') ??
    pick(/Chrome\/([\d.]+)/, 'Chrome')
  if (byBrand) return byBrand

  // Safari 判定は最後。`Version/x Safari/y` の形を持ち、かつ
  // Android 標準ブラウザや WebView（wv）ではないこと。
  // これを絞らないと Android 標準ブラウザが "Safari 4" になる。
  if (/Safari\//.test(ua) && !/Android|; wv\)/.test(ua)) {
    return pick(/Version\/([\d.]+)/, 'Safari') ?? 'Safari'
  }
  return null
}

function osFromUa(ua: string): string | null {
  let m: RegExpMatchArray | null

  // Windows Phone は Android を併記することがあるので先に判定する
  if ((m = ua.match(/Windows Phone (\d+(?:\.\d+)?)/))) return `Windows Phone ${m[1]}`
  if ((m = ua.match(/Windows NT ([\d.]+)/))) {
    // Windows 11 も UA 上は 10.0 を名乗るため、UA だけでは区別できない
    return m[1] === '10.0' ? 'Windows 10/11' : `Windows NT ${m[1]}`
  }
  if ((m = ua.match(/Android (\d+(?:\.\d+)?)/))) return `Android ${m[1]}`
  if ((m = ua.match(/(?:iPhone OS|CPU OS) (\d+)[._](\d+)/))) return `iOS ${m[1]}.${m[2]}`
  if (/iPad|iPhone|iPod/.test(ua)) return 'iOS'
  if (/CrOS/.test(ua)) return 'ChromeOS'
  // Apple は macOS のバージョンを 10.15.7 で凍結しているため、
  // 実際の値は取れない。CH の platform-version があればそちらが正。
  if (/Mac OS X/.test(ua)) return 'macOS'
  if (/Linux/.test(ua)) return 'Linux'
  return null
}

function deviceFromUa(ua: string): Device {
  if (isBot(ua)) return 'bot'
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua)) return 'tablet'
  // Android は「Mobile を含まない」= タブレット、が慣例
  if (/Android/.test(ua) && !/Mobile/.test(ua)) return 'tablet'
  if (/Mobi|iPhone|iPod|Android|Windows Phone/i.test(ua)) return 'mobile'
  return 'desktop'
}

/**
 * Chromium の `Sec-CH-UA-Platform-Version` は Windows だけ独自体系。
 * 0.1=7 / 0.2=8 / 0.3=8.1 / 1〜10=10 / 13以上=11
 */
function windowsFromPlatformVersion(version: string | null): string {
  if (!version) return 'Windows'
  const major = Number(version.split('.')[0])
  const minor = Number(version.split('.')[1] ?? '0')
  if (!Number.isFinite(major)) return 'Windows'
  if (major === 0) {
    if (minor === 1) return 'Windows 7'
    if (minor === 2) return 'Windows 8'
    if (minor === 3) return 'Windows 8.1'
    return 'Windows'
  }
  return major >= 13 ? 'Windows 11' : 'Windows 10'
}

/** Client Hints のクォート付き値（`"Windows"`）を素の文字列に戻す */
function unquote(v: string | undefined): string | null {
  if (!v) return null
  const s = v.trim().replace(/^"|"$/g, '')
  // Chromium は不明時に文字列 "Unknown" を送ってくる。null と同義に扱う
  if (s.length === 0 || s === 'Unknown') return null
  return s
}

/**
 * 生 IP を COOKIE_SECRET を鍵とした HMAC-SHA256 でハッシュ化する。
 * 単純な SHA-256 だと IPv4 は空間が狭く総当たりで復元できてしまうため、
 * 必ず秘密鍵付きにする。
 */
export async function hashIp(ip: string, secret: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(ip))
  const bytes = new Uint8Array(sig)
  let hex = ''
  for (let i = 0; i < 8; i++) hex += bytes[i]!.toString(16).padStart(2, '0')
  return hex
}

export async function extractClientInfo(c: Context<Env>): Promise<ClientInfo> {
  const h = (name: string) => c.req.header(name) ?? undefined

  // Cloudflare が付ける実クライアント IP のみを信じる。
  // x-real-ip / x-forwarded-for はクライアントが自由に詐称できるので使わない。
  const rawIp = h('cf-connecting-ip')
  const ip = rawIp && rawIp.length <= 45 ? rawIp : null

  // request.cf は型上 optional。ローカル dev ではプレースホルダが入る
  const cf = (c.req.raw as { cf?: Record<string, unknown> }).cf
  const str = (k: string): string | null => {
    const v = cf?.[k]
    return typeof v === 'string' && v.length > 0 ? v : null
  }

  const asnNumber = typeof cf?.['asn'] === 'number' ? (cf['asn'] as number) : null
  const asOrg = str('asOrganization')
  const asn = asnNumber !== null ? (asOrg ? `AS${asnNumber} ${asOrg}` : `AS${asnNumber}`) : asOrg

  const rawUa = h('user-agent') ?? null
  const ua = rawUa ? cap(rawUa, MAX_UA_LENGTH) : null

  // --- ブラウザ: Client Hints を優先 ---
  const chBrand = parseUaBrands(h('sec-ch-ua'))
  const chMobile = h('sec-ch-ua-mobile')
  const chPlatform = unquote(h('sec-ch-ua-platform'))
  const chPlatformVer = unquote(h('sec-ch-ua-platform-version'))
  const chModel = unquote(h('sec-ch-ua-model'))

  const browser = chBrand
    ? `${chBrand.brand} ${chBrand.version.split('.')[0]}`
    : rawUa
      ? browserFromUa(rawUa)
      : null

  // --- OS ---
  let os: string | null = null
  if (chPlatform === 'Windows') {
    os = windowsFromPlatformVersion(chPlatformVer)
  } else if (chPlatform) {
    os = chPlatformVer ? `${chPlatform} ${chPlatformVer.split('.').slice(0, 2).join('.')}` : chPlatform
  } else if (rawUa) {
    os = osFromUa(rawUa)
  }

  // --- 端末種別 ---
  // Client Hints の ?1 は「モバイル」の明示的な申告なので最優先。
  // ?0 のときだけ UA を見てタブレットかデスクトップかを分ける
  // （sec-ch-ua-mobile にタブレットを表す値が無いため）。
  let device: Device | null = null
  const uaDevice = rawUa ? deviceFromUa(rawUa) : null
  if (uaDevice === 'bot') {
    device = 'bot'
  } else if (chMobile === '?1') {
    device = 'mobile'
  } else if (chMobile === '?0') {
    device = uaDevice === 'tablet' ? 'tablet' : 'desktop'
  } else {
    device = uaDevice
  }

  return {
    ip,
    ipHash: ip ? await hashIp(ip, c.env.COOKIE_SECRET) : null,
    country: cap(str('country'), 8),
    region: cap(str('region')),
    city: cap(str('city')),
    timezone: cap(str('timezone')),
    asn: cap(asn),
    device,
    os: cap(os),
    browser: cap(browser),
    model: cap(chModel),
    ua,
  }
}

/**
 * 高エントロピーな Client Hints を次回以降のリクエストで送ってもらう。
 *
 * **重要**: Chromium は Accept-CH を「トップレベルのナビゲーション応答」でしか
 * 解釈しない（"We only parse and persist Client Hints for the top-level document."）。
 * fetch / XHR の応答に付けても無視されるので、必ず index.html を返す応答に付けること。
 * これを守らないと sec-ch-ua-model は永久に届かず、機種名が NULL のままになる。
 */
export function clientHintHeaders(): Record<string, string> {
  return {
    'Accept-CH': 'Sec-CH-UA-Platform-Version, Sec-CH-UA-Model',
    'Critical-CH': 'Sec-CH-UA-Platform-Version, Sec-CH-UA-Model',
    Vary: 'Sec-CH-UA, Sec-CH-UA-Mobile, Sec-CH-UA-Platform',
  }
}
