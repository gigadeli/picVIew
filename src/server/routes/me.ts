import { Hono } from 'hono'
import { zValidator } from '../lib/validator'
import { updateMeSchema } from '../../shared/schema'
import { EMOJIS, MAX_CAPTION_LENGTH, MAX_COMMENT_LENGTH, MAX_IMAGES } from '../../shared/constants'
import type { Env } from '../env'
import { updateDisplayName } from '../db/users'

export const me = new Hono<Env>()
  /**
   * Cookie が無ければ anonId ミドルウェアがこの時点で発行済み。
   * クライアントは起動時にこれを1回叩けば以後 Cookie が付く。
   */
  .get('/', (c) => {
    return c.json({
      user: c.get('user'),
      limits: {
        maxImages: MAX_IMAGES,
        maxCaptionLength: MAX_CAPTION_LENGTH,
        maxCommentLength: MAX_COMMENT_LENGTH,
        emojis: EMOJIS,
      },
    })
  })

  .patch('/', zValidator('json', updateMeSchema), async (c) => {
    const { displayName } = c.req.valid('json')
    const user = c.get('user')
    await updateDisplayName(c.env.DB, user.id, displayName)
    return c.json({ user: { ...user, displayName } })
  })
