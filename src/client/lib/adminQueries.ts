import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query'
import { ADMIN_PAGE_SIZE } from '../../shared/constants'
import type { AdminAction, AdminPostSummary, AdminUser, Paginated } from '../../shared/types'
import { ApiRequestError, api, toError } from '../api'

/**
 * 管理画面（/admin）専用のデータフック。
 * 通常フィードの queries.ts とはキャッシュ空間を分ける。
 */

export const adminKeys = {
  session: ['admin', 'session'] as const,
  posts: ['admin', 'posts'] as const,
  users: ['admin', 'users'] as const,
  actions: ['admin', 'actions'] as const,
}

/**
 * 401 を「セッション切れ」として扱い、キャッシュ上のログイン状態を落とす。
 *
 * これが無いと、Cookie の有効期限（12時間）が切れた後も
 * session クエリは staleTime: Infinity のキャッシュを返し続けるため、
 * 一覧だけが 401 で失敗し、ログインフォームに戻れない状態で固まる。
 */
function handleUnauthorized(qc: QueryClient, err: unknown): never {
  if (err instanceof ApiRequestError && err.status === 401) {
    qc.setQueryData(adminKeys.session, { authenticated: false })
  }
  throw err
}

// --- 認証 --------------------------------------------------------------------

export function useAdminSession() {
  return useQuery({
    queryKey: adminKeys.session,
    queryFn: async (): Promise<{ authenticated: boolean }> => {
      const res = await api.admin.session.$get()
      if (!res.ok) throw await toError(res)
      return res.json()
    },
    staleTime: Infinity,
    retry: false,
  })
}

export function useAdminLogin() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (password: string) => {
      const res = await api.admin.login.$post({ json: { password } })
      if (!res.ok) throw await toError(res)
      return res.json()
    },
    onSuccess: () => {
      qc.setQueryData(adminKeys.session, { authenticated: true })
      // ログアウト→再ログイン時に、前のセッションで取った一覧が残らないようにする
      qc.removeQueries({ queryKey: adminKeys.posts })
      qc.removeQueries({ queryKey: adminKeys.users })
      qc.removeQueries({ queryKey: adminKeys.actions })
    },
  })
}

export function useAdminLogout() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const res = await api.admin.logout.$post()
      if (!res.ok) throw await toError(res)
      return res.json()
    },
    onSuccess: () => {
      qc.setQueryData(adminKeys.session, { authenticated: false })
      qc.removeQueries({ queryKey: adminKeys.posts })
      qc.removeQueries({ queryKey: adminKeys.users })
      qc.removeQueries({ queryKey: adminKeys.actions })
    },
  })
}

// --- 投稿 --------------------------------------------------------------------

export function useAdminPosts() {
  const qc = useQueryClient()
  return useInfiniteQuery({
    queryKey: adminKeys.posts,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<Paginated<AdminPostSummary>> => {
      const res = await api.admin.posts.$get({
        query: {
          limit: String(ADMIN_PAGE_SIZE),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
      })
      if (!res.ok) handleUnauthorized(qc, await toError(res))
      return res.json()
    },
    getNextPageParam: (last) => last.nextCursor,
    // 401 を再試行しても無駄なので、認証切れは即座に表面化させる
    retry: false,
  })
}

export function useAdminDeletePost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.admin.posts[':id'].$delete({ param: { id } })
      if (!res.ok) handleUnauthorized(qc, await toError(res))
      return res.json()
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: adminKeys.posts })
      // 削除は監査ログに残るので、開いていれば一緒に更新する
      void qc.invalidateQueries({ queryKey: adminKeys.actions })
    },
  })
}

// --- ユーザー ----------------------------------------------------------------

export function useAdminUsers() {
  const qc = useQueryClient()
  return useInfiniteQuery({
    queryKey: adminKeys.users,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<Paginated<AdminUser>> => {
      const res = await api.admin.users.$get({
        query: {
          limit: String(ADMIN_PAGE_SIZE),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
      })
      if (!res.ok) handleUnauthorized(qc, await toError(res))
      return res.json()
    },
    getNextPageParam: (last) => last.nextCursor,
    retry: false,
  })
}

// --- 監査ログ ----------------------------------------------------------------

export function useAdminActions() {
  const qc = useQueryClient()
  return useInfiniteQuery({
    queryKey: adminKeys.actions,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<Paginated<AdminAction>> => {
      const res = await api.admin.actions.$get({
        query: {
          limit: String(ADMIN_PAGE_SIZE),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
      })
      if (!res.ok) handleUnauthorized(qc, await toError(res))
      return res.json()
    },
    getNextPageParam: (last) => last.nextCursor,
    retry: false,
  })
}
