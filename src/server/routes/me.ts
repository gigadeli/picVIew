import { Hono } from 'hono'
import { zValidator } from '../lib/validator'
import { updateMeSchema } from '../../shared/schema'
import { EMOJIS, MAX_CAPTION_LENGTH, MAX_COMMENT_LENGTH, MAX_IMAGES } from '../../shared/constants'
import type { Env } from '../env'
import { updateDisplayName } from '../db/users'
import { requireUser } from '../middleware/anonId'

export const me = new Hono<Env>()
  /**
   * Cookie が無ければ user は null。**ここでは発行しない。**
   * GET のたびに users 行が増えると無料枠の書き込みが尽きるため、
   * 発行は最初の書き込み（投稿・コメント・リアクション）まで遅らせる。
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

  .patch('/', requireUser, zValidator('json', updateMeSchema), async (c) => {
    const { displayName } = c.req.valid('json')
    const user = c.get('me')
    await updateDisplayName(c.env.DB, user.id, displayName)
    return c.json({ user: { ...user, displayName } })
  })
