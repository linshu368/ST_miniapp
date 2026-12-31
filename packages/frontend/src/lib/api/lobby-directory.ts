'use client';

import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  isCacheableLobbyDirectory,
  LOBBY_CARDS_PAGE_SIZE,
  type LobbyDirectoryData,
  type LobbyDirectoryQuery,
} from '@miniapp/shared';

import {
  fetchLobbyCards,
  readLobbyCardPool,
  readLobbyOrder,
  rememberLobbyCards,
} from './lobby-cards';
import { fetchLobby } from './lobby-fetch';
import { readStoredLobbyList, storeLobbyListWhenIdle } from './lobby-storage';
import type { RequestPriority } from './request-concurrency';

/** 大厅正在看的列表：哪个榜、哪个分区、哪个分类，或者在搜什么。 */
export type LobbyView = Omit<LobbyDirectoryQuery, 'seed'>;

const CACHE_MS = 24 * 60 * 60_000;
// 「推荐」的冷启动卡随机排。每次打开小程序换一次顺序，打开期间不变，重新读取时列表才不会跳。
const visitSeed = Math.floor(Math.random() * 0x1_0000_0000);

export const lobbyDirectoryKey = ({ sort, zone, category, q }: LobbyView) =>
  ['characters', 'directory', sort, zone ?? null, category ?? null, q ?? null] as const;

const storageKey = ({ sort, zone }: LobbyView) => `miniapp:lobby-directory:v1:${zone}:${sort}`;

/** 「角色」分区的推荐另有个人批次，不走公共目录 */
export function isPersonalLobbyView({ sort, zone, category, q }: LobbyView): boolean {
  return sort === 'recommended' && zone === 'character' && !category && !q;
}

async function fetchDirectory(
  client: QueryClient,
  view: LobbyView,
  signal: AbortSignal,
  priority?: RequestPriority
): Promise<LobbyDirectoryData> {
  const params = new URLSearchParams({ sort: view.sort });
  if (view.zone) params.set('zone', view.zone);
  if (view.category) params.set('category', view.category);
  if (view.q) params.set('q', view.q);
  if (view.sort === 'recommended') params.set('seed', String(visitSeed));
  const data = await fetchLobby<LobbyDirectoryData>(`/directory?${params}`, {
    signal,
    cacheable: isCacheableLobbyDirectory(view),
    priority,
  });
  rememberLobbyCards(client, data.characters);

  // 重新读取时顺序可能变了。先把已经翻到的那一段补齐再换，免得列表突然变短、位置丢掉。
  const previous = client.getQueryData<LobbyDirectoryData>(lobbyDirectoryKey(view));
  if (previous) {
    const pool = readLobbyCardPool(client);
    const shown = readLobbyOrder(previous.order, pool, new Map(), 0).characters.length;
    const missing = data.order.slice(0, shown).filter((id) => !pool[id]);
    const pages = Array.from(
      { length: Math.ceil(missing.length / LOBBY_CARDS_PAGE_SIZE) },
      (_, i) => missing.slice(i * LOBBY_CARDS_PAGE_SIZE, (i + 1) * LOBBY_CARDS_PAGE_SIZE)
    );
    await Promise.all(pages.map((ids) => fetchLobbyCards(client, ids, signal)));
  }
  if (view.zone && !view.category && !view.q) storeLobbyListWhenIdle(storageKey(view), data);
  return data;
}

function readStoredDirectory(view: LobbyView): LobbyDirectoryData | undefined {
  if (!view.zone || view.category || view.q) return undefined;
  const { order, characters } = readStoredLobbyList(storageKey(view)) ?? {};
  return order && characters ? { order, characters } : undefined;
}

export function useLobbyDirectoryQuery(view: LobbyView, enabled: boolean) {
  const client = useQueryClient();
  return useQuery<LobbyDirectoryData>({
    queryKey: lobbyDirectoryKey(view),
    queryFn: ({ signal }) => fetchDirectory(client, view, signal),
    enabled,
    initialData: () => (enabled ? readStoredDirectory(view) : undefined),
    initialDataUpdatedAt: 0,
    // 改搜索词时先留着上一次的结果，不闪成空白
    placeholderData: (previous, query) => (view.q && query?.queryKey[5] ? previous : undefined),
    // Cached data keeps the lobby instant, but every mount must reconcile with
    // the database so reordering, delisting, and archival appear immediately.
    staleTime: 0,
    // 有本地快照时先让关键头像完成，再由大厅在 enrich 阶段校准；无数据时仍会立即 fetch。
    refetchOnMount: false,
    gcTime: CACHE_MS,
  });
}

/** 手指刚碰到入口，或者看着一个榜时，先把可能要看的下一个列表备好。 */
export function prefetchLobbyDirectory(
  client: QueryClient,
  view: LobbyView,
  priority?: RequestPriority
): Promise<void> {
  if (isPersonalLobbyView(view)) return Promise.resolve();
  return client.prefetchQuery({
    queryKey: lobbyDirectoryKey(view),
    queryFn: ({ signal }) => fetchDirectory(client, view, signal, priority),
    initialData: () => readStoredDirectory(view),
    initialDataUpdatedAt: 0,
    staleTime: 30_000,
    gcTime: CACHE_MS,
  });
}
