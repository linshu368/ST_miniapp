'use client';

import { useMemo } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  LOBBY_CARDS_PAGE_SIZE,
  type CharacterSummary,
  type GetCharactersData,
} from '@miniapp/shared';

import { fetchLobby } from './lobby-fetch';

/**
 * 见过的卡都放进同一个池子，各个榜、分类和搜索只各自记一份 id 顺序。
 * 换个榜看到同一张卡不用再下载，返回大厅时翻过的也都还在。
 */
interface PoolEntry {
  /** null = 问过服务端，已经不公开了 */
  card: CharacterSummary | null;
  at: number;
}
export type LobbyCardPool = Readonly<Record<string, PoolEntry>>;

const POOL_KEY = ['characters', 'pool'] as const;
const EMPTY_POOL: LobbyCardPool = {};
/** 翻到更早取的卡时顺手重取一次，改名、换封面、下架都能跟上；取到之前照旧显示 */
const CARD_MAX_AGE_MS = 30 * 60_000;

export function rememberLobbyCards(
  client: QueryClient,
  cards: readonly CharacterSummary[],
  requestedIds: readonly string[] = []
): void {
  if (!cards.length && !requestedIds.length) return;
  client.setQueryDefaults(POOL_KEY, { gcTime: Infinity, staleTime: Infinity });
  client.setQueryData<LobbyCardPool>(POOL_KEY, (pool) => {
    const at = Date.now();
    const next: Record<string, PoolEntry> = { ...pool };
    for (const id of requestedIds) next[id] = { card: null, at };
    for (const card of cards) next[card.id] = { card, at };
    return next;
  });
}

export function readLobbyCardPool(client: QueryClient): LobbyCardPool {
  return client.getQueryData<LobbyCardPool>(POOL_KEY) ?? EMPTY_POOL;
}

/** 只订阅，不发请求 */
function useLobbyCardPool(): LobbyCardPool {
  const { data } = useQuery<LobbyCardPool>({
    queryKey: POOL_KEY,
    queryFn: () => EMPTY_POOL,
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return data ?? EMPTY_POOL;
}

/** 已经见过的公开卡片，给会话列表和对话页先垫个名字和封面；从不为此下载目录。 */
export function useCachedLobbyCards(): ReadonlyMap<string, CharacterSummary> | undefined {
  const pool = useLobbyCardPool();
  return useMemo(() => {
    const cards = Object.entries(pool).flatMap(([id, { card }]) =>
      card ? [[id, card] as const] : []
    );
    return cards.length ? new Map(cards) : undefined;
  }, [pool]);
}

/**
 * 按顺序能连着显示到哪、接下来该取哪些。中间缺一张就停在那里，不跳过去，
 * 否则缺的补上时后面的卡会整体往下挪。
 * @param heads 随顺序一起拿到、可能还没进池子的卡（本地存的首屏）
 * @param need 希望至少备好多少张
 */
export function readLobbyOrder(
  order: readonly string[],
  pool: LobbyCardPool,
  heads: ReadonlyMap<string, CharacterSummary>,
  need: number,
  now = Date.now()
) {
  const characters: CharacterSummary[] = [];
  const nextIds: string[] = [];
  let hasTail = false;
  for (const id of order) {
    const entry = pool[id];
    const card = entry ? entry.card : heads.get(id);
    const outdated = entry ? now - entry.at > CARD_MAX_AGE_MS : !card?.avatar_url;
    if (card === undefined) hasTail = true;
    if (!hasTail && card) characters.push(card);
    const wanted = nextIds.length > 0 || characters.length < need;
    if ((card === undefined || outdated) && wanted && nextIds.length < LOBBY_CARDS_PAGE_SIZE)
      nextIds.push(id);
    if (hasTail && (!wanted || nextIds.length === LOBBY_CARDS_PAGE_SIZE)) break;
  }
  return { characters, nextIds, hasTail };
}

export async function fetchLobbyCards(
  client: QueryClient,
  ids: readonly string[],
  signal?: AbortSignal
): Promise<void> {
  const { characters } = await fetchLobby<GetCharactersData>(`/cards?ids=${ids.join(',')}`, {
    signal,
    cacheable: true,
  });
  rememberLobbyCards(client, characters, ids);
}

export function useLobbyCards(
  order: readonly string[] | undefined,
  heads: readonly CharacterSummary[] | undefined,
  need: number
) {
  const client = useQueryClient();
  const pool = useLobbyCardPool();
  const headMap = useMemo(() => new Map(heads?.map((card) => [card.id, card])), [heads]);
  const { characters, nextIds, hasTail } = useMemo(
    () => readLobbyOrder(order ?? [], pool, headMap, need),
    [order, pool, headMap, need]
  );
  const page = useQuery({
    queryKey: ['characters', 'cards', nextIds],
    queryFn: async ({ signal }) => {
      await fetchLobbyCards(client, nextIds, signal);
      return nextIds.length;
    },
    enabled: nextIds.length > 0,
    staleTime: 0,
    gcTime: 0,
    retry: 1,
  });
  return {
    characters,
    hasTail,
    // 断网时请求会停在 paused，也算在等，不能当成没人去取
    loading: page.fetchStatus !== 'idle',
    failed: page.isError,
    retry: page.refetch,
  };
}
