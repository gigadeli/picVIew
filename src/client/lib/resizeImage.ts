import {
  IMAGE_SIZE_BUDGET,
  MIN_RESIZE_MAX_EDGE,
  MIN_RESIZE_QUALITY,
  RESIZE_MAX_EDGE,
  RESIZE_QUALITY,
} from '../../shared/constants'

export type EncodeFormat = 'image/webp' | 'image/jpeg'

export type PreparedImage = {
  /** 圧縮後のファイル。これをそのままアップロードする */
  file: File
  width: number
  height: number
  /** プレビュー用 object URL。不要になったら revoke すること */
  previewUrl: string
  originalSize: number
  /** 実際に採用された形式と品質（UI の表示とデバッグ用） */
  format: EncodeFormat
  quality: number
}

function fitWithin(w: number, h: number, maxEdge: number): { w: number; h: number } {
  if (w <= maxEdge && h <= maxEdge) return { w, h }
  const scale = maxEdge / Math.max(w, h)
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) }
}

/** canvas を1枚用意する。OffscreenCanvas が無い環境では通常の canvas を使う */
function makeCanvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  return el
}

function toBlob(
  canvas: OffscreenCanvas | HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob> {
  if ('convertToBlob' in canvas) {
    return canvas.convertToBlob({ type, quality })
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('画像の変換に失敗しました'))),
      type,
      quality,
    )
  })
}

/**
 * canvas が WebP エンコードに対応しているかを1度だけ調べる。
 *
 * **Safari（iOS・デスクトップとも全バージョン）は canvas の WebP 書き出しに非対応**で、
 * 仕様上その場合は「黙って PNG を返す」ことになっている。
 * これに気付かないと、iPhone だけ写真が PNG のまま巨大化して
 * サイズ上限に引っかかる（実際 2.7MB の写真が 1.6MB にしかならなかった）。
 * 要求した type と返ってきた Blob の type を突き合わせて判定する。
 */
let formatProbe: Promise<EncodeFormat> | null = null
export function detectEncodeFormat(): Promise<EncodeFormat> {
  formatProbe ??= (async () => {
    try {
      const canvas = makeCanvas(8, 8)
      const ctx = canvas.getContext('2d') as
        | OffscreenCanvasRenderingContext2D
        | CanvasRenderingContext2D
        | null
      if (!ctx) return 'image/jpeg'
      ctx.fillStyle = '#888'
      ctx.fillRect(0, 0, 8, 8)

      const blob = await toBlob(canvas, 'image/webp', 0.8)
      return blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg'
    } catch {
      return 'image/jpeg'
    }
  })()
  return formatProbe
}

async function encode(
  bitmap: ImageBitmap,
  maxEdge: number,
  quality: number,
  format: EncodeFormat,
): Promise<{ blob: Blob; w: number; h: number }> {
  const { w, h } = fitWithin(bitmap.width, bitmap.height, maxEdge)
  const canvas = makeCanvas(w, h)
  const ctx = canvas.getContext('2d') as
    | OffscreenCanvasRenderingContext2D
    | CanvasRenderingContext2D
    | null
  if (!ctx) throw new Error('2d context を取得できません')

  // JPEG は透過を持てない。塗らずに書き出すと透過部分が黒く潰れるので白で埋める
  if (format === 'image/jpeg') {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, w, h)
  }
  ctx.drawImage(bitmap, 0, 0, w, h)

  return { blob: await toBlob(canvas, format, quality), w, h }
}

/**
 * アップロード前にブラウザ側で縮小・再エンコードする。
 *
 * - 転送量が大幅に減るので、Worker 経由アップロードでも十分速い
 * - canvas を経由するので EXIF が落ちる。位置情報の意図しない共有を防げる
 * - **必ず IMAGE_SIZE_BUDGET 以下に収まるまで作り直す**。
 *   1回エンコードして終わりにすると、WebP 非対応ブラウザや
 *   情報量の多い写真でサーバに弾かれる。
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  const format = await detectEncodeFormat()

  // EXIF の回転を反映させる。iPhone の写真は横向きで撮ると
  // 回転情報を持つことが多く、無視すると倒れたまま保存される
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    bitmap = await createImageBitmap(file)
  }

  try {
    let maxEdge = RESIZE_MAX_EDGE
    let quality = RESIZE_QUALITY
    let best: { blob: Blob; w: number; h: number } | null = null

    // 品質 → 寸法の順に落として、予算内に収まるまで最大10回試す
    for (let attempt = 0; attempt < 10; attempt++) {
      const result = await encode(bitmap, maxEdge, quality, format)
      best = result
      if (result.blob.size <= IMAGE_SIZE_BUDGET) break

      if (quality > MIN_RESIZE_QUALITY) {
        quality = Math.max(MIN_RESIZE_QUALITY, Math.round((quality - 0.12) * 100) / 100)
      } else if (maxEdge > MIN_RESIZE_MAX_EDGE) {
        maxEdge = Math.max(MIN_RESIZE_MAX_EDGE, Math.round(maxEdge * 0.8))
      } else {
        break // これ以上落とすと見るに堪えないので諦める
      }
    }

    if (!best) throw new Error('画像を変換できませんでした')
    if (best.blob.size > IMAGE_SIZE_BUDGET) {
      const size =
        best.blob.size >= 1024 * 1024
          ? `${(best.blob.size / 1024 / 1024).toFixed(1)}MB`
          : `${Math.round(best.blob.size / 1024)}KB`
      const limit = `${Math.round(IMAGE_SIZE_BUDGET / 1024)}KB`
      throw new Error(
        `この画像は圧縮しても ${size} までしか小さくならず、上限の ${limit} を超えます。` +
          '解像度の低い画像を選ぶか、あらかじめ縮小してから再度お試しください',
      )
    }

    const ext = format === 'image/webp' ? 'webp' : 'jpg'
    const name = file.name.replace(/\.[^.]+$/, '') + '.' + ext
    const converted = new File([best.blob], name, { type: format })

    return {
      file: converted,
      width: best.w,
      height: best.h,
      previewUrl: URL.createObjectURL(converted),
      originalSize: file.size,
      format,
      quality,
    }
  } finally {
    bitmap.close()
  }
}
