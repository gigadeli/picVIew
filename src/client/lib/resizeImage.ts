import { RESIZE_MAX_EDGE, RESIZE_QUALITY } from '../../shared/constants'

export type PreparedImage = {
  /** 圧縮後のファイル。これをそのままアップロードする */
  file: File
  width: number
  height: number
  /** プレビュー用 object URL。不要になったら revoke すること */
  previewUrl: string
  originalSize: number
}

function fitWithin(w: number, h: number, maxEdge: number): { w: number; h: number } {
  if (w <= maxEdge && h <= maxEdge) return { w, h }
  const scale = maxEdge / Math.max(w, h)
  return { w: Math.round(w * scale), h: Math.round(h * scale) }
}

/**
 * アップロード前にブラウザ側で縮小 + WebP 変換する。
 *
 * - 転送量が 1/10 前後になるので、Worker 経由アップロードでも十分速い
 * - canvas を経由するので EXIF が落ちる。位置情報の意図しない共有を防げる
 * - OffscreenCanvas が無い環境（古い Safari 等）は通常の canvas にフォールバック
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(file)
  const { w, h } = fitWithin(bitmap.width, bitmap.height, RESIZE_MAX_EDGE)

  let blob: Blob
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(w, h)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('2d context を取得できません')
      ctx.drawImage(bitmap, 0, 0, w, h)
      blob = await canvas.convertToBlob({ type: 'image/webp', quality: RESIZE_QUALITY })
    } else {
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('2d context を取得できません')
      ctx.drawImage(bitmap, 0, 0, w, h)
      blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('画像の変換に失敗しました'))),
          'image/webp',
          RESIZE_QUALITY,
        )
      })
    }
  } finally {
    bitmap.close()
  }

  const name = file.name.replace(/\.[^.]+$/, '') + '.webp'
  const converted = new File([blob], name, { type: 'image/webp' })

  return {
    file: converted,
    width: w,
    height: h,
    previewUrl: URL.createObjectURL(converted),
    originalSize: file.size,
  }
}
