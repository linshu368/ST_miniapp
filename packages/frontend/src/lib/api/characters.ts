'use client';

import type {
  GetCharacterByIdData,
  GetCharactersData,
  LobbyLatestBadgeData,
} from '@miniapp/shared';
import { LOBBY_ROTATION_HEAD_SIZE } from '@miniapp/shared';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import { accountScope } from '@/lib/auth/session';

import { apiClient, type ApiRequestInit } from './client';
import { rememberLobbyCards } from './lobby-cards';
import { fetchLobby } from './lobby-fetch';
import { readStoredLobbyList, storeLobbyListWhenIdle } from './lobby-storage';
import { useRefetchOnForeground } from './use-refetch-on-foreground';

/** 公共推荐首屏：12 张；给 ids 就按原来的 id 校准，已下架的不返回。 */
async function fetchPublicHead(
  client: QueryClient,
  signal?: AbortSignal,
  ids?: readonly string[]
): Promise<GetCharactersData> {
  const { characters } = await fetchLobby<GetCharactersData>(
    `?sort=recommended&limit=${LOBBY_ROTATION_HEAD_SIZE}${ids?.length ? `&ids=${ids.join(',')}` : ''}`,
    { signal, cacheable: false }
  );
  rememberLobbyCards(client, characters, ids);
  if (!ids?.length) storeLobbyListWhenIdle(PUBLIC_HEAD_CACHE_KEY, { characters });
  return { characters };
}

async function fetchCharacterById(
  id: string,
  signal?: AbortSignal,
  sessionId?: string | null,
  queuePriority?: ApiRequestInit['queuePriority']
): Promise<GetCharacterByIdData> {
  const query = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : '';
  return apiClient<GetCharacterByIdData>(`/api/characters/${id}${query}`, {
    signal,
    queuePriority,
  });
}

// ==== Query Keys ====
export const characterKeys = {
  all: ['characters'] as const,
  worlds: () => [...characterKeys.all, 'worlds'] as const,
  detail: (id: string, sessionId?: string | null) =>
    [...characterKeys.all, 'detail', id, accountScope(), sessionId ?? null] as const,
  publicHead: (ids?: readonly string[]) =>
    [...characterKeys.all, 'public-head', ids ?? 'default'] as const,
  latestBadge: () => [...characterKeys.all, 'latest-badge'] as const,
};

const PUBLIC_HEAD_CACHE_KEY = 'miniapp:lobby-public-head:v1';

// ==== React Query hooks（业务层唯一入口）====

/** 全部大世界卡，MOD 选「专用于哪张卡」时按名字挑；大厅自己不用这份。 */
export function useWorldCharactersQuery() {
  return useQuery({
    queryKey: characterKeys.worlds(),
    queryFn: ({ signal }) =>
      fetchLobby<GetCharactersData>('?sort=recommended&format=advanced', {
        signal,
        cacheable: false,
      }),
  });
}

/**
 * 纯公开大厅头预取（credentials: 'omit'）：供冷启动期与 /api/auth/session 并行起飞，
 * 不携带任何用户凭据；大厅挂载后 usePublicLobbyHead 复用同一缓存与在途请求，无重复发包。
 */
export function prefetchPublicLobbyHead(queryClient: QueryClient): Promise<void> {
  return queryClient.prefetchQuery({
    queryKey: characterKeys.publicHead(),
    queryFn: ({ signal }) => fetchPublicHead(queryClient, signal),
    staleTime: 30_000,
  });
}

export function usePublicLobbyHead(enabled: boolean, ids?: readonly string[], forceFresh = false) {
  const client = useQueryClient();
  return useQuery({
    queryKey: characterKeys.publicHead(ids),
    queryFn: ({ signal }) => fetchPublicHead(client, signal, ids),
    enabled,
    initialData: () =>
      enabled && !forceFresh && !ids?.length
        ? readStoredLobbyList(PUBLIC_HEAD_CACHE_KEY)
        : undefined,
    initialDataUpdatedAt: 0,
    staleTime: forceFresh ? 0 : 30_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

/**
 * 首页「最新」入口的 New 提醒。判定在服务端，所以离开首页再回来不会重复提示。
 * 不做轮询：上新是运营的低频动作，进页面和切回前台各拉一次就够，也避免和 ST 启动抢资源。
 */
export function useLobbyLatestBadgeQuery({ enabled = true }: { enabled?: boolean } = {}) {
  const query = useQuery<LobbyLatestBadgeData>({
    queryKey: characterKeys.latestBadge(),
    queryFn: ({ signal }) =>
      apiClient<LobbyLatestBadgeData>('/api/characters/latest-badge', { signal }),
    enabled,
    // 角标非 P0；拉长鲜活期，减少回前台与列表争槽。
    staleTime: 60_000,
    refetchOnMount: 'always',
  });
  // refetch() 不受 enabled 约束，推迟期间切回前台也不能提前发。
  useRefetchOnForeground(query.refetch, enabled);
  return query;
}

export function useMarkLobbyLatestSeenMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient<LobbyLatestBadgeData>('/api/characters/latest-seen', { method: 'POST' }),
    // 首屏的查询可能还在飞，不取消的话它回来会把提醒重新点亮。
    onMutate: () => client.cancelQueries({ queryKey: characterKeys.latestBadge() }),
    onSuccess: () => {
      client.setQueryData<LobbyLatestBadgeData>(characterKeys.latestBadge(), { has_new: false });
    },
    // 写失败就宁可让 New 留着：水位线没推进，下次进首页仍该提醒。
    retry: 2,
  });
}

/**
 * `enabled: false` 供只在兜底时才需要详情的调用方使用（如 /chats 历史行先用大厅摘要）。
 */
export function useCharacterQuery(
  id: string | undefined,
  options: {
    enabled?: boolean;
    sessionId?: string | null;
    queuePriority?: ApiRequestInit['queuePriority'];
    staleTime?: number;
  } = {}
) {
  return useQuery<GetCharacterByIdData>({
    queryKey: id ? characterKeys.detail(id, options.sessionId) : characterKeys.all,
    enabled: !!id && options.enabled !== false,
    ...(options.staleTime === undefined ? {} : { staleTime: options.staleTime }),
    queryFn: async ({ signal }) => {
      if (!id) throw new Error('character id is required');
      return fetchCharacterById(id, signal, options.sessionId, options.queuePriority);
    },
  });
}
