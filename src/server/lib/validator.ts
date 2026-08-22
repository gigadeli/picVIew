import { zValidator as baseValidator } from '@hono/zod-validator'
import type { ValidationTargets } from 'hono'
import type { ZodType } from 'zod'

/**
 * zValidator のエラー形式を ApiError に揃えるラッパ。
 *
 * hook で c.json(...) を返すと、その型が RPC のレスポンス型に
 * 合流するので、クライアント側でも 400 の形が型として見える。
 */
export function zValidator<T extends ZodType, Target extends keyof ValidationTargets>(
  target: Target,
  schema: T,
) {
  return baseValidator(target, schema, (result, c) => {
    if (!result.success) {
      const fields: Record<string, string[]> = {}
      for (const issue of result.error.issues) {
        const key = issue.path.join('.') || '_'
        ;(fields[key] ??= []).push(issue.message)
      }
      return c.json({ error: { message: '入力内容を確認してください', fields } }, 400)
    }
    return undefined
  })
}
