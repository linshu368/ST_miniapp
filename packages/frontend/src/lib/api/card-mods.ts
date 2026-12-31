'use client';

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import {
  ADVANCED_ASSIST_TIMEOUT_MS,
  type AssistCardModData,
  type AssistCardModRequest,
  type CardMod,
  type CardModActiveData,
  type CardModChoices,
  type CardModContent,
  type CardModLibraryData,
  type CardModMarketData,
  type CardModMarketQuery,
  type CardModScope,
  type GetCardModData,
  type PublishCardModRequest,
  type PutCardModChoicesData,
  type TransferAdvancedImageData,
} from '@miniapp/shared';
import { accountScope } from '@/lib/auth/session';
import { refreshAdvancedChatViews } from './advanced-chat';
import { apiClient } from './client';

export const cardModKeys = {
  all: (user = accountScope()) => ['card-mods', user] as const,
  detail: (id: string) => [...cardModKeys.all(), 'detail', id] as const,
  markets: () => [...cardModKeys.all(), 'market'] as const,
  market: (query: MarketFilter) => [...cardModKeys.markets(), query] as const,
  library: () => [...cardModKeys.all(), 'library'] as const,
  actives: () => [...cardModKeys.all(), 'active'] as const,
  /** null = 不在对话里，只有全局的 */
  active: (sessionId: string | null) => [...cardModKeys.actives(), sessionId ?? 'global'] as const,
};
const modPath = (id: string) => `/api/card-mods/${encodeURIComponent(id)}`;

/** 同一个 id 重放得到同一个 MOD；content 用来复制一份。 */
export function createCardMod(id: string, content?: CardModContent) {
  return apiClient<GetCardModData>('/api/card-mods', {
    method: 'POST',
    body: JSON.stringify({ id, content }),
    timeoutMs: 60_000,
    idempotent: true,
  });
}

/** 重放由修订号去重。 */
export function saveCardMod(id: string, revision: number, content: CardModContent) {
  return apiClient<GetCardModData>(modPath(id), {
    method: 'PATCH',
    body: JSON.stringify({ expected_revision: revision, content }),
    timeoutMs: 60_000,
    idempotent: true,
  });
}

/** 说一句，帮忙写成三种提示词；只拿回来，不保存。 */
export function assistCardMod(body: AssistCardModRequest, signal: AbortSignal) {
  return apiClient<AssistCardModData>('/api/card-mods/assist', {
    method: 'POST',
    body: JSON.stringify(body),
    timeoutMs: ADVANCED_ASSIST_TIMEOUT_MS,
    signal,
  });
}

export function fetchCardMod(id: string) {
  return apiClient<GetCardModData>(modPath(id), { queuePriority: 'critical' });
}

export function transferCardModImage(url: string) {
  return apiClient<TransferAdvancedImageData>('/api/card-mods/image-transfers', {
    method: 'POST',
    body: JSON.stringify({ url }),
    timeoutMs: 60_000,
    idempotent: true,
  });
}

export function useCardModQuery(id: string, enabled = true) {
  return useQuery({
    queryKey: cardModKeys.detail(id),
    enabled,
    queryFn: ({ signal }) =>
      apiClient<GetCardModData>(modPath(id), { signal, queuePriority: 'critical' }),
    staleTime: 30_000,
  });
}

export type MarketFilter = Omit<CardModMarketQuery, 'page'>;
export function useCardModMarketQuery(filter: MarketFilter) {
  return useInfiniteQuery({
    queryKey: cardModKeys.market(filter),
    initialPageParam: 1,
    queryFn: ({ signal, pageParam }) => {
      const params = new URLSearchParams({ page: String(pageParam) });
      for (const [key, value] of Object.entries(filter)) if (value) params.set(key, value);
      return apiClient<CardModMarketData>(`/api/card-mods/market?${params}`, { signal });
    },
    getNextPageParam: ({ page, has_more }) => (has_more ? page + 1 : undefined),
    // 换筛选、打字搜索时先留着上一份，列表不闪
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

export function useCardModLibraryQuery(enabled = true) {
  return useQuery({
    queryKey: cardModKeys.library(),
    enabled,
    queryFn: ({ signal }) => apiClient<CardModLibraryData>('/api/card-mods/library', { signal }),
    staleTime: 30_000,
  });
}

export function useActiveCardModsQuery(sessionId: string | null, enabled = true) {
  return useQuery({
    queryKey: cardModKeys.active(sessionId),
    enabled,
    queryFn: ({ signal }) =>
      apiClient<CardModActiveData>(
        `/api/card-mods/active${sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : ''}`,
        { signal }
      ),
    staleTime: 30_000,
  });
}

/** 开着的 MOD 变了：对话页的样子、别处的「生效中」都要跟着换。 */
function useActiveChanged() {
  const client = useQueryClient();
  return (sessionId: string | null, data?: CardModActiveData) => {
    if (data) client.setQueryData(cardModKeys.active(sessionId), data);
    const fresh = data && cardModKeys.active(sessionId).at(-1);
    void client.invalidateQueries({
      queryKey: cardModKeys.actives(),
      predicate: ({ queryKey }) => queryKey.at(-1) !== fresh,
    });
    void client.invalidateQueries({ queryKey: cardModKeys.library() });
    refreshAdvancedChatViews(client);
  };
}

/** 编辑器存上以后：列表跟着换；私有的存了就生效，开着它的对话也要换。 */
export function useCardModSaved() {
  const client = useQueryClient();
  const changed = useActiveChanged();
  return (mod: CardMod) => {
    client.setQueryData<GetCardModData>(cardModKeys.detail(mod.id), { mod });
    const live = mod.state === 'ready' && mod.visibility === 'private' && !mod.unpublished_changes;
    if (live) changed(null);
    else void client.invalidateQueries({ queryKey: cardModKeys.library() });
  };
}

/** scope = null 是停用：列表里马上拿掉，没停成再放回来。 */
export function useSetCardModScopeMutation(sessionId: string | null) {
  const client = useQueryClient();
  const changed = useActiveChanged();
  return useMutation({
    retry: false,
    // 连着点几个开关时按先后发，后到的结果才是最新的
    scope: { id: 'card-mod-scope' },
    mutationFn: ({ id, scope }: { id: string; scope: CardModScope | null }) =>
      apiClient<CardModActiveData>(`${modPath(id)}/scope`, {
        method: 'PUT',
        body: JSON.stringify({ scope, session_id: sessionId ?? undefined }),
      }),
    onMutate: ({ id, scope }) => {
      if (scope !== null) return;
      client.setQueryData<CardModActiveData>(
        cardModKeys.active(sessionId),
        (now) => now && { ...now, items: now.items.filter((item) => item.id !== id) }
      );
    },
    onSuccess: (data) => changed(sessionId, data),
    onError: () => changed(sessionId),
  });
}

/** 这段对话里每一项用谁的：界面先变，后台再存。 */
export function useSaveCardModChoices(sessionId: string) {
  const client = useQueryClient();
  const key = cardModKeys.active(sessionId);
  return useMutation({
    retry: false,
    scope: { id: 'card-mod-choices' },
    mutationFn: (choices: CardModChoices) =>
      apiClient<PutCardModChoicesData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId)}/mod-choices`,
        { method: 'PUT', body: JSON.stringify({ choices }) }
      ),
    onMutate: (choices) => {
      client.setQueryData<CardModActiveData>(key, (now) => now && { ...now, choices });
    },
    onSuccess: () => refreshAdvancedChatViews(client),
    onError: () => client.invalidateQueries({ queryKey: key }),
  });
}

const forget = (client: QueryClient, id: string) =>
  client.setQueryData<CardModLibraryData>(
    cardModKeys.library(),
    (now) => now && { items: now.items.filter((item) => item.id !== id) }
  );

/** 把别人的 MOD 移出已拥有，开着的一起停掉。 */
export function useDropCardModMutation() {
  const client = useQueryClient();
  const changed = useActiveChanged();
  return useMutation({
    retry: false,
    mutationFn: (id: string) =>
      apiClient<object>(`/api/card-mods/library/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: (_data, id) => {
      forget(client, id);
      changed(null);
    },
  });
}

export function useDeleteCardModMutation() {
  const client = useQueryClient();
  const changed = useActiveChanged();
  return useMutation({
    retry: false,
    mutationFn: (id: string) => apiClient<object>(modPath(id), { method: 'DELETE' }),
    onSuccess: (_data, id) => {
      forget(client, id);
      // 编辑页还开着这一份，清掉缓存会让它闪一下「打不开」
      void client.invalidateQueries({ queryKey: cardModKeys.detail(id), refetchType: 'none' });
      void client.invalidateQueries({ queryKey: cardModKeys.markets() });
      changed(null);
    },
  });
}

export function usePublishCardModMutation() {
  const client = useQueryClient();
  const changed = useActiveChanged();
  return useMutation({
    retry: false,
    mutationFn: ({ id, body }: { id: string; body: PublishCardModRequest }) =>
      apiClient<GetCardModData>(`${modPath(id)}/publish`, {
        method: 'POST',
        body: JSON.stringify(body),
        // 公开前可能要等一次内容检查
        timeoutMs: 75_000,
      }),
    onSuccess: (data, { id }) => {
      client.setQueryData(cardModKeys.detail(id), data);
      void client.invalidateQueries({ queryKey: cardModKeys.markets() });
      changed(null);
    },
  });
}
