'use client';

import type {
  ApiResponse,
  GetCharacterByIdData,
  GetCharactersData,
  LobbyLatestBadgeData,
  LobbySort,
} from '@miniapp/shared';
import {
  CharacterSummarySchema,
  DEFAULT_LOBBY_SORT,
  isLobbyBoard,
  LOBBY_ROTATION_HEAD_SIZE,
} from '@miniapp/shared';
import { useMemo } from 'react';
import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';

import { getMobilePerformancePolicy } from '@/lib/mobile-performance';
import { createRequestId, timedFetch } from '@/lib/perf/request-timing';
import { accountScope } from '@/lib/auth/session';
import { isWorldCard } from '@/lib/lobby-zone';
import { isStandaloneSpaSurface } from '@/lib/policy/runtime-surface';
import { isExpiredSignedAvatarUrl } from '@/lib/supabase-image';

import { API_URL, apiClient, type ApiRequestInit } from './client';
import { useRefetchOnForeground } from './use-refetch-on-foreground';

interface CharactersFetchOptions {
  headOnly?: boolean;
  ids?: readonly string[];
  /** 大世界分区：只要大世界卡 */
  worldOnly?: boolean;
}

// ==== 纯 fetch 函数（私有，不导出给业务）====
async function fetchCharacters(
  sort: LobbySort,
  signal?: AbortSignal,
  { headOnly = false, ids, worldOnly = false }: CharactersFetchOptions = {}
): Promise<GetCharactersData> {
  // 大厅经 Vercel 同源代理，不走 apiClient；仍占 critical 槽，避免与直连 Railway 旁路齐射。
  // 与后端、代理的缓存头一致：只有「推荐」每次重排，榜单和「最新」顺序固定。
  const fixedOrder = sort !== 'recommended';
  const query = `?sort=${sort}${headOnly ? `&limit=${LOBBY_ROTATION_HEAD_SIZE}` : ''}${ids?.length ? `&ids=${ids.join(',')}` : ''}${worldOnly ? '&format=advanced' : ''}`;
  // Backend publishes the same public directory/cache headers; static Web/Android has no Next proxy.
  const endpoint = isStandaloneSpaSurface()
    ? `${API_URL}/api/characters${query}`
    : `/api/lobby-characters${query}`;
  const data = await timedFetch(
    endpoint,
    { ...(fixedOrder ? {} : { cache: 'no-store' as const }), credentials: 'omit', signal },
    {
      requestId: createRequestId(),
      priority: 'critical',
      timeoutMs: getMobilePerformancePolicy().lobbyRequestTimeoutMs,
    },
    async (response) => {
      const json = (await response.json().catch((error: unknown) => {
        if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
        return null;
      })) as ApiResponse<GetCharactersData> | null;
      if (!response.ok || !json?.success) {
        throw new Error(
          json && !json.success ? json.error.message : `API error: ${response.status}`
        );
      }
      // An older upstream may ignore limit. Never write a partial head into the full-directory cache.
      if (ids && json.data.characters.some((card) => !ids.includes(card.id)))
        throw new Error('旧版目录不支持指定角色校准');
      if (headOnly) {
        const head = {
          ...json.data,
          characters: json.data.characters.slice(0, LOBBY_ROTATION_HEAD_SIZE),
        };
        return head;
      }
      // 后端还没更新时会忽略 format、返回整份目录
      if (worldOnly) return { characters: json.data.characters.filter(isWorldCard) };
      return json.data;
    }
  );
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  // A late body must not overwrite cached cards after its total deadline expired.
  if (headOnly) {
    if (!ids?.length) persistPublicLobbyHead(data);
  } else if (!isLobbyBoard(sort)) persistCharacters(cacheKey(sort, worldOnly), data);
  return data;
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
  lists: () => [...characterKeys.all, 'list'] as const,
  list: (sort: LobbySort) => [...characterKeys.all, 'list', sort] as const,
  worlds: (sort: LobbySort) => [...characterKeys.all, 'worlds', sort] as const,
  detail: (id: string, sessionId?: string | null) =>
    [...characterKeys.all, 'detail', id, accountScope(), sessionId ?? null] as const,
  publicHead: (ids?: readonly string[]) =>
    [...characterKeys.all, 'public-head', ids ?? 'default'] as const,
  latestBadge: () => [...characterKeys.all, 'latest-badge'] as const,
};

// v4 隔离「推荐 / 最新」两套顺序，并弃用只存单一顺序的 v3 快照。
// 榜单不落本地：每份都是整个目录，再存三份会挤爆 localStorage 的 5MB，连推荐也存不下。
const CHARACTER_CACHE_KEY_PREFIX = 'miniapp:lobby-characters:v4';
const CHARACTER_CACHE_MAX_AGE_MS = 24 * 60 * 60_000;
const PUBLIC_HEAD_CACHE_KEY = 'miniapp:lobby-public-head:v1';

function cacheKey(sort: LobbySort, worldOnly = false): string {
  if (worldOnly) return `miniapp:lobby-worlds:v1:${sort}`;
  return sort === 'recommended'
    ? 'miniapp:lobby-characters:v5:recommended'
    : `${CHARACTER_CACHE_KEY_PREFIX}:${sort}`;
}

function readPersistedCatalogue(
  key: string
): { data: GetCharactersData; savedAt: number } | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return undefined;
    const cached = JSON.parse(raw) as { savedAt?: number; data?: GetCharactersData };
    const characters = CharacterSummarySchema.array().safeParse(cached.data?.characters);
    if (
      !Number.isFinite(cached.savedAt) ||
      !cached.savedAt ||
      cached.savedAt > Date.now() ||
      Date.now() - cached.savedAt > CHARACTER_CACHE_MAX_AGE_MS ||
      !characters.success
    ) {
      window.localStorage.removeItem(key);
      return undefined;
    }
    const ageMs = Date.now() - cached.savedAt;
    const list = characters.data.map((item) =>
      isExpiredSignedAvatarUrl(item.avatar_url, ageMs) ? { ...item, avatar_url: '' } : item
    );
    return { data: { characters: list }, savedAt: cached.savedAt };
  } catch {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* Storage is optional. */
    }
    return undefined;
  }
}

function readPersistedCharacters(
  sort: LobbySort,
  worldOnly = false
): GetCharactersData | undefined {
  return readPersistedCatalogue(cacheKey(sort, worldOnly))?.data;
}

function readPersistedPublicLobbyHead(): GetCharactersData | undefined {
  return readPersistedCatalogue(PUBLIC_HEAD_CACHE_KEY)?.data;
}

const pendingPersist = new Map<string, GetCharactersData>();
let persistScheduled = false;
let pendingPublicHead: GetCharactersData | undefined;

function flushPersistedCharacters(): void {
  persistScheduled = false;
  for (const [key, data] of pendingPersist) {
    try {
      window.localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data }));
    } catch {
      // 隐私模式或 quota 满时只使用 React Query 内存缓存。
    }
  }
  pendingPersist.clear();
  if (pendingPublicHead) {
    try {
      window.localStorage.setItem(
        PUBLIC_HEAD_CACHE_KEY,
        JSON.stringify({ savedAt: Date.now(), data: pendingPublicHead })
      );
    } catch {
      // 与完整目录一样，storage 不可用时只保留 React Query 内存结果。
    }
    pendingPublicHead = undefined;
  }
}

// 整表 stringify + 同步写 localStorage 是主线程长任务；放在响应回调里会和列表渲染、
// tab 切换动画挤在同一帧（Sentry 里 Response.json.then 长帧 p50 约 190ms）。
// 推迟到空闲帧，同一份列表的多次响应只写最后一份。
function persistCharacters(key: string, data: GetCharactersData): void {
  pendingPersist.set(key, data);
  schedulePersistedCharacters();
}

function persistPublicLobbyHead(data: GetCharactersData): void {
  pendingPublicHead = data;
  schedulePersistedCharacters();
}

function schedulePersistedCharacters(): void {
  if (persistScheduled) return;
  persistScheduled = true;
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(flushPersistedCharacters, { timeout: 3000 });
  } else {
    window.setTimeout(flushPersistedCharacters, 500);
  }
}

// ==== React Query hooks（业务层唯一入口）====

/** Same keys and fetch owners as the lobby, with passive observers only. */
export function cachedLobbyCharacterQueries(includePersisted = true) {
  const head = includePersisted ? readPersistedCatalogue(PUBLIC_HEAD_CACHE_KEY) : undefined;
  return [
    ...(['recommended', 'latest'] as const).map((sort) => {
      const cached = includePersisted ? readPersistedCatalogue(cacheKey(sort)) : undefined;
      return {
        queryKey: characterKeys.list(sort),
        queryFn: ({ signal }: { signal: AbortSignal }) => fetchCharacters(sort, signal),
        initialData: cached?.data,
        initialDataUpdatedAt: cached?.savedAt,
        enabled: false,
      };
    }),
    {
      queryKey: characterKeys.publicHead(),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchCharacters('recommended', signal, { headOnly: true }),
      initialData: head?.data,
      initialDataUpdatedAt: head?.savedAt,
      enabled: false,
    },
  ];
}

/** Subscribe to existing public summaries; disabled observers never dispatch a catalogue read. */
export function useCachedLobbyCharacters(includePersisted = true): GetCharactersData | undefined {
  const queries = useMemo(() => cachedLobbyCharacterQueries(includePersisted), [includePersisted]);
  const [recommended, latest, head] = useQueries({ queries });
  const { data: recommendedData, dataUpdatedAt: recommendedAt = 0 } = recommended ?? {};
  const { data: latestData, dataUpdatedAt: latestAt = 0 } = latest ?? {};
  const { data: headData, dataUpdatedAt: headAt = 0 } = head ?? {};
  return useMemo(() => {
    const sources = [
      { data: recommendedData, at: recommendedAt },
      { data: latestData, at: latestAt },
      { data: headData, at: headAt },
    ].filter((source) => source.data !== undefined);
    if (!sources.length) return undefined;
    // More recent public data wins; no recommendation order or private detail is cached here.
    sources.sort((a, b) => a.at - b.at);
    const cards = new Map(
      sources.flatMap(
        (source) => source.data?.characters.map((card) => [card.id, card] as const) ?? []
      )
    );
    return { characters: [...cards.values()] };
  }, [recommendedData, latestData, headData, recommendedAt, latestAt, headAt]);
}

export function useCharactersQuery(
  sort: LobbySort = DEFAULT_LOBBY_SORT,
  enabled = true,
  worldOnly = false
) {
  return useQuery<GetCharactersData>({
    queryKey: worldOnly ? characterKeys.worlds(sort) : characterKeys.list(sort),
    queryFn: ({ signal }) => fetchCharacters(sort, signal, { worldOnly }),
    enabled,
    initialData: () => (enabled ? readPersistedCharacters(sort, worldOnly) : undefined),
    // Persisted data keeps the lobby instant, but every mount must reconcile with
    // the database so reordering, delisting, and archival appear immediately.
    staleTime: 0,
    // 有本地快照时先让关键头像完成，再由大厅在 enrich 阶段校准；无数据时仍会立即 fetch。
    refetchOnMount: false,
    gcTime: CHARACTER_CACHE_MAX_AGE_MS,
  });
}

export function prefetchCharactersQuery(
  queryClient: QueryClient,
  sort: LobbySort = DEFAULT_LOBBY_SORT
): Promise<void> {
  // The recommended tab fetches its personalized 12-card head on entry.
  if (sort === 'recommended') return Promise.resolve();
  return queryClient.prefetchQuery({
    queryKey: characterKeys.list(sort),
    queryFn: ({ signal }) => fetchCharacters(sort, signal),
    initialData: () => readPersistedCharacters(sort),
    staleTime: 30_000,
    gcTime: CHARACTER_CACHE_MAX_AGE_MS,
  });
}

/** 手指刚碰到「大世界」就开始取，切过去时多半已经到了。 */
export function prefetchWorldCharacters(queryClient: QueryClient): Promise<void> {
  return queryClient.prefetchQuery({
    queryKey: characterKeys.worlds('recommended'),
    queryFn: ({ signal }) => fetchCharacters('recommended', signal, { worldOnly: true }),
    staleTime: 30_000,
    gcTime: CHARACTER_CACHE_MAX_AGE_MS,
  });
}

/**
 * 纯公开大厅头预取（credentials: 'omit'）：供冷启动期与 /api/auth/session 并行起飞，
 * 不携带任何用户凭据；大厅挂载后 usePublicLobbyHead 复用同一缓存与在途请求，无重复发包。
 */
export function prefetchPublicLobbyHead(queryClient: QueryClient): Promise<void> {
  return queryClient.prefetchQuery({
    queryKey: characterKeys.publicHead(),
    queryFn: ({ signal }) => fetchCharacters('recommended', signal, { headOnly: true }),
    staleTime: 30_000,
  });
}

/** An old server can only hydrate a user-requested refresh through its full catalog. */
export async function readLegacyHeadCards(client: QueryClient, order: string[]) {
  const catalogue = await client.fetchQuery({
    queryKey: characterKeys.list('recommended'),
    queryFn: ({ signal }) => fetchCharacters('recommended', signal),
    staleTime: 30_000,
  });
  const byId = new Map(catalogue.characters.map((card) => [card.id, card]));
  const character_ids = order.filter((id) => byId.has(id));
  const head_ids = character_ids.slice(0, LOBBY_ROTATION_HEAD_SIZE);
  return { character_ids, head_ids, head_cards: head_ids.map((id) => byId.get(id)!) };
}

export function usePublicLobbyHead(enabled: boolean, ids?: readonly string[], forceFresh = false) {
  return useQuery({
    queryKey: characterKeys.publicHead(ids),
    queryFn: ({ signal }) => fetchCharacters('recommended', signal, { headOnly: true, ids }),
    enabled,
    initialData: () =>
      enabled && !forceFresh && !ids?.length ? readPersistedPublicLobbyHead() : undefined,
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
