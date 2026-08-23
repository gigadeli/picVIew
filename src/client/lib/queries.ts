import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query'
import type { Emoji } from '../../shared/constants'
import { FEED_PAGE_SIZE } from '../../shared/constants'
import type { Comment, Paginated, Post, PublicUser } from '../../shared/types'
import { api, toError } from '../api'
import type { PreparedImage } from './resizeImage'

export const keys = {
  me: ['me'] as const,
  feed: ['feed'] as const,
  post: (id: string) => ['post', id] as const,
  comments: (id: string) => ['comments', id] as const,
}

type FeedData = InfiniteData<Paginated<Post>, string | null>

// --- 参照 --------------------------------------------------------------------

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    // Cookie がまだ無い訪問者では user が null で返る。
    // サーバ側で「読み取りでは匿名IDを発行しない」ようにしたため、
    // 名前が付くのは最初の書き込み（投稿・コメント・リアクション）のとき。
    queryFn: async (): Promise<{ user: PublicUser | null }> => {
      const res = await api.me.$get()
      if (!res.ok) throw await toError(res)
      return res.json()
    },
    staleTime: Infinity,
  })
}

export function useFeed() {
  return useInfiniteQuery({
    queryKey: keys.feed,
    initialPageParam: null as string | null,
    // 戻り値に共有 DTO を明示しておくと、サーバの推論結果が
    // 想定どおりの形かをここで型チェックできる。
    queryFn: async ({ pageParam }): Promise<Paginated<Post>> => {
      const res = await api.posts.$get({
        query: {
          limit: String(FEED_PAGE_SIZE),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
      })
      if (!res.ok) throw await toError(res)
      return res.json()
    },
    getNextPageParam: (last) => last.nextCursor,
  })
}

export function usePost(id: string) {
  return useQuery({
    queryKey: keys.post(id),
    queryFn: async (): Promise<Post> => {
      const res = await api.posts[':id'].$get({ param: { id } })
      if (!res.ok) throw await toError(res)
      const { post } = await res.json()
      return post
    },
  })
}

export function useComments(id: string) {
  return useQuery({
    queryKey: keys.comments(id),
    queryFn: async (): Promise<Comment[]> => {
      const res = await api.posts[':id'].comments.$get({ param: { id } })
      if (!res.ok) throw await toError(res)
      const { items } = await res.json()
      return items
    },
  })
}

// --- 投稿作成 -----------------------------------------------------------------

/**
 * multipart は RPC を通さず素の fetch を使う。
 * サーバ側で zValidator('form') を使えていない（File を扱えない）ため、
 * hc 側にも入力の型が生えないので、ここは型の恩恵を受けられない箇所。
 */
export function useCreatePost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: { caption: string; images: PreparedImage[] }) => {
      const fd = new FormData()
      fd.set('caption', input.caption)
      fd.set(
        'meta',
        JSON.stringify(input.images.map((i) => ({ width: i.width, height: i.height }))),
      )
      for (const img of input.images) fd.append('images', img.file)

      const res = await fetch('/api/posts', { method: 'POST', body: fd })
      if (!res.ok) throw await toError(res)
      const data = (await res.json()) as { post: Post }
      return data.post
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.feed })
    },
  })
}

// --- リアクション（楽観的更新）------------------------------------------------

function applyReaction(post: Post, emoji: Emoji, active: boolean): Post {
  const already = post.myReactions.includes(emoji)
  if (already === active) return post

  const delta = active ? 1 : -1
  const next = { ...post.reactions }
  const n = (next[emoji] ?? 0) + delta
  if (n > 0) next[emoji] = n
  else delete next[emoji]

  return {
    ...post,
    reactions: next,
    myReactions: active
      ? [...post.myReactions, emoji]
      : post.myReactions.filter((e) => e !== emoji),
  }
}

export function useToggleReaction(postId: string) {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async ({
      emoji,
      active,
    }: {
      emoji: Emoji
      active: boolean
    }): Promise<{ reactions: Partial<Record<Emoji, number>>; myReactions: Emoji[] }> => {
      const res = await api.posts[':id'].reactions.$put({
        param: { id: postId },
        json: { emoji, active },
      })
      if (!res.ok) throw await toError(res)
      return res.json()
    },

    // 送信前に UI を先に更新する
    onMutate: async ({ emoji, active }) => {
      await Promise.all([
        qc.cancelQueries({ queryKey: keys.feed }),
        qc.cancelQueries({ queryKey: keys.post(postId) }),
      ])

      const prevFeed = qc.getQueryData<FeedData>(keys.feed)
      const prevPost = qc.getQueryData<Post>(keys.post(postId))

      qc.setQueryData<FeedData>(keys.feed, (old) =>
        old
          ? {
              ...old,
              pages: old.pages.map((p) => ({
                ...p,
                items: p.items.map((it) =>
                  it.id === postId ? applyReaction(it, emoji, active) : it,
                ),
              })),
            }
          : old,
      )
      qc.setQueryData<Post>(keys.post(postId), (old) =>
        old ? applyReaction(old, emoji, active) : old,
      )

      return { prevFeed, prevPost }
    },

    // 失敗したら巻き戻す
    onError: (_err, _vars, ctx) => {
      if (ctx?.prevFeed) qc.setQueryData(keys.feed, ctx.prevFeed)
      if (ctx?.prevPost) qc.setQueryData(keys.post(postId), ctx.prevPost)
    },

    // サーバが返した確定値で上書き
    onSuccess: (data) => {
      const patch = (p: Post): Post => ({
        ...p,
        reactions: data.reactions,
        myReactions: data.myReactions,
      })
      qc.setQueryData<FeedData>(keys.feed, (old) =>
        old
          ? {
              ...old,
              pages: old.pages.map((page) => ({
                ...page,
                items: page.items.map((it) => (it.id === postId ? patch(it) : it)),
              })),
            }
          : old,
      )
      qc.setQueryData<Post>(keys.post(postId), (old) => (old ? patch(old) : old))
    },
  })
}

// --- コメント -----------------------------------------------------------------

export function useAddComment(postId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: string): Promise<Comment> => {
      const res = await api.posts[':id'].comments.$post({
        param: { id: postId },
        json: { body },
      })
      if (!res.ok) throw await toError(res)
      const { comment } = await res.json()
      return comment
    },
    onSuccess: (comment) => {
      qc.setQueryData<Comment[]>(keys.comments(postId), (old) => [...(old ?? []), comment])
      void qc.invalidateQueries({ queryKey: keys.feed })
    },
  })
}

export function useDeleteComment(postId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (commentId: string) => {
      const res = await api.comments[':id'].$delete({ param: { id: commentId } })
      if (!res.ok) throw await toError(res)
      return res.json()
    },
    onSuccess: (_data, commentId) => {
      qc.setQueryData<Comment[]>(keys.comments(postId), (old) =>
        (old ?? []).filter((c) => c.id !== commentId),
      )
      void qc.invalidateQueries({ queryKey: keys.feed })
    },
  })
}

// --- 投稿の編集・削除 ---------------------------------------------------------

export function useUpdateCaption(postId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (caption: string): Promise<Post> => {
      const res = await api.posts[':id'].$patch({
        param: { id: postId },
        json: { caption },
      })
      if (!res.ok) throw await toError(res)
      const { post } = await res.json()
      return post
    },
    onSuccess: (post) => {
      qc.setQueryData(keys.post(postId), post)
      void qc.invalidateQueries({ queryKey: keys.feed })
    },
  })
}

export function useDeletePost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (postId: string) => {
      const res = await api.posts[':id'].$delete({ param: { id: postId } })
      if (!res.ok) throw await toError(res)
      return res.json()
    },
    onSuccess: (_d, postId) => {
      qc.removeQueries({ queryKey: keys.post(postId) })
      void qc.invalidateQueries({ queryKey: keys.feed })
    },
  })
}

export function useUpdateDisplayName() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (displayName: string): Promise<{ user: PublicUser | null }> => {
      const res = await api.me.$patch({ json: { displayName } })
      if (!res.ok) throw await toError(res)
      return res.json()
    },
    onSuccess: (data) => {
      qc.setQueryData(keys.me, data)
      void qc.invalidateQueries({ queryKey: keys.feed })
    },
  })
}
