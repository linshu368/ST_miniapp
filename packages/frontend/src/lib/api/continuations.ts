'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CONTINUATION_LOBBY_LIMIT,
  type AdoptContinuationSettingData,
  type ContinuationBadgeTapData,
  type ContinuationPlaySettingKey,
  type ContinuationSharePreviewData,
  type GetConversationData,
  type ListCharacterContinuationsData,
  type ListMyContinuationsData,
  type PublicCreatorContinuationsData,
  type PublishContinuationData,
  type PublishContinuationRequest,
  type SearchContinuationsData,
  type UpdateContinuationData,
  type UpdateContinuationRequest,
} from '@miniapp/shared';
import { apiClient } from './client';
import { characterKeys } from './characters';
import { conversationKeys } from './conversations';
import { favoriteKeys } from './favorites';
import { generationConfigKeys } from './generation-config';
import { prosePresetKeys } from './prose-presets';
import { userSettingsKeys } from './settings';

export const continuationKeys = {
  all: ['continuations'] as const,
  preview: (conversationId: string) =>
    [...continuationKeys.all, 'preview', conversationId] as const,
  ofCharacter: (characterId: string, sort: 'hot' | 'new') =>
    [...continuationKeys.all, 'of-character', characterId, sort] as const,
  search: (q: string) => [...continuationKeys.all, 'search', q] as const,
  lobby: (sort: 'hot' | 'new') => [...continuationKeys.all, 'lobby', sort] as const,
  creator: (publicCreatorId: string) =>
    [...continuationKeys.all, 'creator', publicCreatorId] as const,
  mine: () => [...continuationKeys.all, 'mine'] as const,
};

/** 分享抽屉：打开时读条件、默认标题、底卡封面和能带上的设定。 */
export function useContinuationPreviewQuery(conversationId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: continuationKeys.preview(conversationId ?? ''),
    enabled: enabled && Boolean(conversationId),
    queryFn: ({ signal }) =>
      apiClient<ContinuationSharePreviewData>(
        `/api/v1/conversations/${encodeURIComponent(conversationId!)}/continuation-preview`,
        { signal }
      ),
    staleTime: 0,
    retry: false,
  });
}

export function usePublishContinuationMutation(conversationId: string | null) {
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: (body: PublishContinuationRequest) =>
      apiClient<PublishContinuationData>(
        `/api/v1/conversations/${encodeURIComponent(conversationId!)}/continuations`,
        // 请求带幂等键：传输层断了原样重放不会发出两张续章。
        { method: 'POST', body: JSON.stringify(body), timeoutMs: 20_000, idempotent: true }
      ),
    onSuccess: (data) => {
      void client.invalidateQueries({ queryKey: continuationKeys.all });
      void client.invalidateQueries({
        queryKey: continuationKeys.ofCharacter(
          data.continuation.continuation.base_character_id,
          'hot'
        ),
      });
    },
  });
}

/** 点分享图标：「15%」角标按账号计次，点满 3 次不再显示。只改本页缓存里的角标状态。 */
export function useContinuationBadgeTapMutation(conversationId: string | null) {
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: () =>
      apiClient<ContinuationBadgeTapData>('/api/continuations/badge-tap', { method: 'POST' }),
    onSuccess: (data) => {
      if (!conversationId) return;
      client.setQueryData<GetConversationData>(
        conversationKeys.detail(conversationId),
        (current) =>
          current?.continuation_share
            ? {
                ...current,
                continuation_share: { ...current.continuation_share, show_badge: data.show_badge },
              }
            : current
      );
    },
  });
}

/** 底卡详情「玩家的续章」一排和「全部」列表。 */
export function useCharacterContinuationsQuery(
  characterId: string,
  sort: 'hot' | 'new',
  enabled: boolean
) {
  return useInfiniteQuery({
    queryKey: continuationKeys.ofCharacter(characterId, sort),
    enabled,
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) =>
      apiClient<ListCharacterContinuationsData>(
        `/api/characters/${encodeURIComponent(characterId)}/continuations?sort=${sort}&page=${pageParam}&limit=12`,
        { signal, queuePriority: 'background' }
      ),
    getNextPageParam: (page, pages) => (page.has_more ? pages.length + 1 : undefined),
    staleTime: 60_000,
  });
}

export function useSearchContinuationsQuery(q: string, enabled: boolean) {
  const query = q.trim();
  return useQuery({
    queryKey: continuationKeys.search(query),
    enabled: enabled && query.length > 0,
    queryFn: ({ signal }) =>
      apiClient<SearchContinuationsData>(
        `/api/continuations?q=${encodeURIComponent(query.slice(0, 40))}`,
        { signal }
      ),
    staleTime: 60_000,
    placeholderData: (previous) => previous,
  });
}

/** 大厅分类条「续章」：和角色卡一样一次取全，列表滚动时再分批画。 */
export function useLobbyContinuationsQuery(sort: 'hot' | 'new', enabled: boolean) {
  return useQuery({
    queryKey: continuationKeys.lobby(sort),
    enabled,
    queryFn: ({ signal }) =>
      apiClient<SearchContinuationsData>(
        `/api/continuations?sort=${sort}&limit=${CONTINUATION_LOBBY_LIMIT}`,
        { signal }
      ),
    staleTime: 60_000,
  });
}

export function usePublicCreatorContinuations(publicCreatorId: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: continuationKeys.creator(publicCreatorId),
    enabled,
    initialPageParam: 1,
    staleTime: 0,
    queryFn: ({ pageParam, signal }) =>
      apiClient<PublicCreatorContinuationsData>(
        `/api/creators/${encodeURIComponent(publicCreatorId)}/continuations?page=${pageParam}`,
        { signal }
      ),
    getNextPageParam: (page) => (page.has_more ? page.page + 1 : undefined),
    retry: false,
  });
}

/** 「TA 还这样玩」用上一项：改的是全局设置，相关缓存一起刷新。 */
export function useAdoptContinuationSettingMutation(continuationId: string) {
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: (key: ContinuationPlaySettingKey) =>
      apiClient<AdoptContinuationSettingData>(
        `/api/continuations/${encodeURIComponent(continuationId)}/adopt`,
        { method: 'POST', body: JSON.stringify({ key }) }
      ),
    onSuccess: () => invalidatePlaySettings(client),
  });
}

export function invalidatePlaySettings(client: ReturnType<typeof useQueryClient>) {
  void client.invalidateQueries({ queryKey: userSettingsKeys.all });
  void client.invalidateQueries({ queryKey: generationConfigKeys.detail });
  void client.invalidateQueries({ queryKey: prosePresetKeys.all });
}

export function useMyContinuationsQuery(enabled = true) {
  return useQuery({
    queryKey: continuationKeys.mine(),
    enabled,
    queryFn: ({ signal }) =>
      apiClient<ListMyContinuationsData>('/api/creator/continuations', { signal }),
    staleTime: 30_000,
  });
}

function useMyContinuationWrite<TVariables>(
  request: (variables: TVariables) => Promise<UpdateContinuationData>
) {
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: request,
    onSuccess: (data) => {
      client.setQueryData<ListMyContinuationsData>(continuationKeys.mine(), (current) =>
        current
          ? {
              continuations: current.continuations.map((item) =>
                item.id === data.continuation.id ? data.continuation : item
              ),
            }
          : current
      );
      // 标题、封面、公开状态会出现在详情、收藏、底卡那一排和作者空间。
      void client.invalidateQueries({ queryKey: characterKeys.all });
      void client.invalidateQueries({ queryKey: favoriteKeys.all });
      void client.invalidateQueries({
        queryKey: continuationKeys.all,
        predicate: (query) => query.queryKey[1] !== 'mine',
      });
    },
  });
}

export function useUpdateContinuationMutation(continuationId: string) {
  return useMyContinuationWrite((body: UpdateContinuationRequest) =>
    apiClient<UpdateContinuationData>(
      `/api/creator/continuations/${encodeURIComponent(continuationId)}`,
      { method: 'PATCH', body: JSON.stringify(body) }
    )
  );
}

export function useSetContinuationPublicMutation() {
  return useMyContinuationWrite(({ id, open }: { id: string; open: boolean }) =>
    apiClient<UpdateContinuationData>(
      `/api/creator/continuations/${encodeURIComponent(id)}/${open ? 'republish' : 'withdraw'}`,
      { method: 'POST' }
    )
  );
}
