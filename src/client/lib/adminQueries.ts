import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { ADMIN_PAGE_SIZE } from '../../shared/constants'
import type { AdminPostSummary, AdminUser, Paginated } from '../../shared/types'
import { api, toError } from '../api'

/**
 * 管理画面（/admin）専用のデータフック。
 * 通常フィードの queries.ts とはキャッシュ空間を分ける。
 */

export const adminKeys = {
  session: ['admin', 'session'] as const,
  posts: ['admin', 'posts'] as const,
  users: ['admin', 'users'] as const,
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
    },
  })
}

// --- 投稿 --------------------------------------------------------------------

export function useAdminPosts() {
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
      if (!res.ok) throw await toError(res)
      return res.json()
    },
    getNextPageParam: (last) => last.nextCursor,
  })
}

export function useAdminDeletePost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.admin.posts[':id'].$delete({ param: { id } })
      if (!res.ok) throw await toError(res)
      return res.json()
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: adminKeys.posts })
    },
  })
}

// --- ユーザー ----------------------------------------------------------------

export function useAdminUsers() {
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
      if (!res.ok) throw await toError(res)
      return res.json()
    },
    getNextPageParam: (last) => last.nextCursor,
  })
}
