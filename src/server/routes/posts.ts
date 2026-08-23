import { Hono } from 'hono'
import { z } from 'zod'
import { MAX_IMAGES, MIN_IMAGES, type Emoji } from '../../shared/constants'
import {
  captionSchema,
  createCommentSchema,
  emojiSchema,
  feedQuerySchema,
  idParamSchema,
  imageMetaSchema,
  updatePostSchema,
} from '../../shared/schema'
import { viewerId, type Env } from '../env'
import { zValidator } from '../lib/validator'
import { badRequest, forbidden, notFound } from '../lib/errors'
import { contentHash, newId } from '../lib/id'
import { verifyImage } from '../lib/images'
import {
  getPost,
  getPostOwner,
  insertPostWithImages,
  listPosts,
  softDeletePost,
  updateCaption,
  type NewImage,
} from '../db/posts'
import { insertComment, listComments } from '../db/comments'
import { addReaction, removeReaction, summarize } from '../db/reactions'
import { rateLimit } from '../middleware/rateLimit'
import { safeWaitUntil } from '../lib/waitUntil'
import { imageCacheKey } from './images'
import { requireUser } from '../middleware/anonId'

const toggleReactionSchema = z.object({
  emoji: emojiSchema,
  /** true=付与 / false=解除。トグルではなく明示的な set なので冪等。 */
  active: z.boolean(),
})

export const posts = new Hono<Env>()
  // --- 一覧 ------------------------------------------------------------------
  .get('/', zValidator('query', feedQuerySchema), async (c) => {
    const { cursor, limit } = c.req.valid('query')
    // Cookie が無くても読める。viewerId が空なら myReactions は空、isMine は false
    const page = await listPosts(c.env.DB, viewerId(c.get('user')), { cursor, limit })
    return c.json(page)
  })

  // --- 作成（multipart）------------------------------------------------------
  .post('/', requireUser, rateLimit('post'), async (c) => {
    // NOTE: zValidator('form') は File を扱えないため、multipart はここだけ手動検証。
    // parseBody({ all: true }) は同名フィールドが1件のとき配列にならないので正規化する。
    const body = await c.req.parseBody({ all: true })

    const rawFiles = body['images']
    const files = (Array.isArray(rawFiles) ? rawFiles : rawFiles === undefined ? [] : [rawFiles])
      .filter((f): f is File => f instanceof File)

    if (files.length < MIN_IMAGES) throw badRequest('画像を1枚以上選択してください')
    if (files.length > MAX_IMAGES) throw badRequest(`画像は最大${MAX_IMAGES}枚です`)

    const caption = captionSchema.safeParse(typeof body['caption'] === 'string' ? body['caption'] : '')
    if (!caption.success) throw badRequest(caption.error.issues[0]?.message ?? 'キャプションが不正です')

    let meta: { width: number; height: number }[]
    try {
      const parsed = imageMetaSchema.safeParse(JSON.parse(String(body['meta'] ?? '[]')))
      if (!parsed.success) throw new Error('invalid')
      meta = parsed.data
    } catch {
      throw badRequest('画像情報が不正です')
    }
    if (meta.length !== files.length) throw badRequest('画像情報と枚数が一致しません')

    const postId = newId('p')
    const createdAt = Date.now()

    // 1) 全画像を検証してメモリ上に組み立てる（この時点では何も永続化しない）
    const images: NewImage[] = await Promise.all(
      files.map(async (file, i) => {
        const { buffer, mime, size } = await verifyImage(file, i)
        return {
          id: newId('i'),
          data: buffer,
          hash: await contentHash(buffer),
          position: i,
          width: meta[i]!.width,
          height: meta[i]!.height,
          contentType: mime,
          size,
        }
      }),
    )

    // 2) 投稿と画像を1回の batch() で書く。
    //    保存先が D1 だけになったので、途中失敗時の補償処理が不要になった。
    //    （R2 構成では「R2 に置いた後で D1 が失敗」を自前で巻き戻す必要があった）
    await insertPostWithImages(
      c.env.DB,
      { id: postId, authorId: c.get('me').id, caption: caption.data, createdAt },
      images,
    )

    const created = await getPost(c.env.DB, c.get('me').id, postId)
    if (!created) throw badRequest('投稿の作成に失敗しました')
    return c.json({ post: created }, 201)
  })

  // --- 詳細 ------------------------------------------------------------------
  .get('/:id', zValidator('param', idParamSchema), async (c) => {
    const { id } = c.req.valid('param')
    const post = await getPost(c.env.DB, viewerId(c.get('user')), id)
    if (!post) throw notFound('投稿が見つかりませんでした')
    return c.json({ post })
  })

  // --- キャプション編集 -------------------------------------------------------
  .patch(
    '/:id',
    requireUser,
    zValidator('param', idParamSchema),
    zValidator('json', updatePostSchema),
    async (c) => {
      const { id } = c.req.valid('param')
      const { caption } = c.req.valid('json')
      const owner = await getPostOwner(c.env.DB, id)
      if (!owner) throw notFound('投稿が見つかりませんでした')
      if (owner !== c.get('me').id) throw forbidden('自分の投稿だけ編集できます')

      await updateCaption(c.env.DB, id, caption)
      const post = await getPost(c.env.DB, c.get('me').id, id)
      return c.json({ post: post! })
    },
  )

  // --- 削除（論理削除）--------------------------------------------------------
  .delete('/:id', requireUser, zValidator('param', idParamSchema), async (c) => {
    const { id } = c.req.valid('param')
    const owner = await getPostOwner(c.env.DB, id)
    if (!owner) throw notFound('投稿が見つかりませんでした')
    if (owner !== c.get('me').id) throw forbidden('自分の投稿だけ削除できます')

    // 画像・コメント・リアクションの実体もここで消える
    const removedImageIds = await softDeletePost(c.env.DB, id)

    // エッジキャッシュも掃除する。ただし Cache API の delete は
    // このリクエストを処理したコロにしか効かない（workers.dev には purge API が無い）。
    // 他コロに残った分は Cache-Control の TTL が切れるまで残る。
    const origin = new URL(c.req.url).origin
    safeWaitUntil(
      c,
      Promise.allSettled(
        removedImageIds.map((imageId) => caches.default.delete(imageCacheKey(origin, imageId))),
      ),
    )

    return c.json({ ok: true as const })
  })

  // --- リアクション -----------------------------------------------------------
  .put(
    '/:id/reactions',
    requireUser,
    zValidator('param', idParamSchema),
    zValidator('json', toggleReactionSchema),
    rateLimit('reaction'),
    async (c) => {
      const { id } = c.req.valid('param')
      const { emoji, active } = c.req.valid('json')
      const userId = c.get('me').id

      if (!(await getPostOwner(c.env.DB, id))) throw notFound('投稿が見つかりませんでした')

      if (active) {
        await addReaction(c.env.DB, id, userId, emoji as Emoji)
      } else {
        await removeReaction(c.env.DB, id, userId, emoji as Emoji)
      }

      const summary = await summarize(c.env.DB, id, userId)
      return c.json({ reactions: summary.counts, myReactions: summary.mine })
    },
  )

  // --- コメント ---------------------------------------------------------------
  .get('/:id/comments', zValidator('param', idParamSchema), async (c) => {
    const { id } = c.req.valid('param')
    // 投稿が消えているのにコメントだけ読めてはいけない。
    // 詳細が 404 なのに本文と投稿者名が取れる状態になっていた。
    if (!(await getPostOwner(c.env.DB, id))) throw notFound('投稿が見つかりませんでした')

    const items = await listComments(c.env.DB, viewerId(c.get('user')), id)
    return c.json({ items })
  })

  .post(
    '/:id/comments',
    requireUser,
    rateLimit('comment'),
    zValidator('param', idParamSchema),
    zValidator('json', createCommentSchema),
    async (c) => {
      const { id } = c.req.valid('param')
      const { body } = c.req.valid('json')
      const user = c.get('me')

      if (!(await getPostOwner(c.env.DB, id))) throw notFound('投稿が見つかりませんでした')

      const commentId = newId('c')
      const createdAt = Date.now()
      await insertComment(c.env.DB, {
        id: commentId,
        postId: id,
        authorId: user.id,
        body,
        createdAt,
      })

      return c.json(
        {
          comment: {
            id: commentId,
            postId: id,
            body,
            createdAt,
            author: user,
            isMine: true,
          },
        },
        201,
      )
    },
  )
