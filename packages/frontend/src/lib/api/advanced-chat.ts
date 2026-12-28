'use client';

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  GetAdvancedChatViewData,
  PatchAdvancedChatSettingsData,
  PatchAdvancedChatSettingsRequest,
} from '@miniapp/shared';
import { apiClient } from './client';

const viewKey = (sessionId: string) => ['conversations', 'advanced-view', sessionId] as const;

/** 作者改过草稿后再进试聊：还没开始的对话要按新内容显示。 */
export function forgetAdvancedChatViews(client: QueryClient): void {
  client.removeQueries({ queryKey: ['conversations', 'advanced-view'] });
}

/** 作者的引导页、开场白、CSS、背景和显示规则。对话开始后内容固定，不必反复拉。 */
export function useAdvancedChatViewQuery(sessionId: string | null) {
  return useQuery({
    queryKey: viewKey(sessionId ?? ''),
    enabled: Boolean(sessionId),
    queryFn: ({ signal }) =>
      apiClient<GetAdvancedChatViewData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId!)}/advanced-view`,
        { signal, queuePriority: 'critical' }
      ),
    // 背景图地址约半小时后失效
    staleTime: 20 * 60_000,
  });
}

/** 拖动时界面先变，松手才存；存失败退回原来的轮数。 */
export function useSaveHistoryRoundsMutation(sessionId: string | null) {
  const client = useQueryClient();
  const setRounds = (rounds: number) =>
    client.setQueryData<GetAdvancedChatViewData>(viewKey(sessionId ?? ''), (current) =>
      current ? { view: { ...current.view, history_rounds: rounds } } : current
    );
  return useMutation({
    retry: false,
    mutationFn: (rounds: number) => {
      const body: PatchAdvancedChatSettingsRequest = { history_rounds: rounds };
      return apiClient<PatchAdvancedChatSettingsData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId!)}/advanced-settings`,
        { method: 'PATCH', body: JSON.stringify(body) }
      );
    },
    onMutate: (rounds) => {
      const previous = client.getQueryData<GetAdvancedChatViewData>(viewKey(sessionId ?? ''));
      setRounds(rounds);
      return previous?.view.history_rounds;
    },
    onError: (_error, _rounds, previous) => {
      if (previous !== undefined) setRounds(previous);
    },
  });
}
