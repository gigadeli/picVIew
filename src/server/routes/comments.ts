import { Hono } from 'hono'
import { idParamSchema } from '../../shared/schema'
import type { Env } from '../env'
import { zValidator } from '../lib/validator'
import { forbidden, notFound } from '../lib/errors'
import { getCommentOwner, softDeleteComment } from '../db/comments'

export const comments = new Hono<Env>()
  .delete('/:id', zValidator('param', idParamSchema), async (c) => {
    const { id } = c.req.valid('param')
    const owner = await getCommentOwner(c.env.DB, id)
    if (!owner) throw notFound('コメントが見つかりませんでした')
    if (owner !== c.get('user').id) throw forbidden('自分のコメントだけ削除できます')

    await softDeleteComment(c.env.DB, id)
    return c.json({ ok: true as const })
  })
