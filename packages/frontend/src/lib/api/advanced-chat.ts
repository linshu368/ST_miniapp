'use client';

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  AdvancedChatView,
  GetAdvancedChatViewData,
  PatchAdvancedChatPreferencesData,
  PatchAdvancedChatPreferencesRequest,
  PatchAdvancedChatSettingsData,
  PatchAdvancedChatSettingsRequest,
} from '@miniapp/shared';
import { apiClient } from './client';

const viewsKey = ['conversations', 'advanced-view'] as const;
const viewKey = (sessionId: string) => [...viewsKey, sessionId] as const;

/** 作者改过草稿后再进试聊：还没开始的对话要按新内容显示。 */
export function forgetAdvancedChatViews(client: QueryClient): void {
  client.removeQueries({ queryKey: viewsKey });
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

function patchViews(
  client: QueryClient,
  key: readonly string[],
  change: (view: AdvancedChatView) => AdvancedChatView
): void {
  client.setQueriesData<GetAdvancedChatViewData>({ queryKey: key }, (current) =>
    current ? { view: change(current.view) } : current
  );
}

/** 这次改的几项原来是什么，存失败时只退回这几项 */
function previousOf<T extends object>(source: T | undefined, patch: Partial<T>): Partial<T> {
  if (!source) return {};
  return Object.fromEntries(
    (Object.keys(patch) as Array<keyof T>).map((key) => [key, source[key]])
  ) as Partial<T>;
}

/** 本对话的设置：界面先变，后台再存；存失败退回原来的。 */
export function useSaveAdvancedChatSettings(sessionId: string | null) {
  const client = useQueryClient();
  const key = viewKey(sessionId ?? '');
  const apply = (patch: PatchAdvancedChatSettingsRequest) =>
    patchViews(client, key, (view) => ({
      ...view,
      settings: { ...view.settings, ...patch },
      history_rounds: patch.history_rounds ?? view.history_rounds,
    }));
  return useMutation({
    retry: false,
    mutationFn: (patch: PatchAdvancedChatSettingsRequest) =>
      apiClient<PatchAdvancedChatSettingsData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId!)}/advanced-settings`,
        { method: 'PATCH', body: JSON.stringify(patch) }
      ),
    onMutate: (patch) => {
      const view = client.getQueryData<GetAdvancedChatViewData>(key)?.view;
      apply(patch);
      return { settings: previousOf(view?.settings, patch), rounds: view?.history_rounds };
    },
    onError: (_error, patch, previous) => {
      if (!previous) return;
      apply(previous.settings);
      if (patch.history_rounds !== undefined && previous.rounds !== undefined)
        patchViews(client, key, (view) => ({ ...view, history_rounds: previous.rounds! }));
    },
  });
}

/** 对所有高级卡对话生效的模型参数，规则同上。 */
export function useSaveAdvancedChatPreferences(sessionId: string | null) {
  const client = useQueryClient();
  const apply = (patch: PatchAdvancedChatPreferencesRequest) =>
    patchViews(client, viewsKey, (view) => ({
      ...view,
      player_params: { ...view.player_params, ...patch },
    }));
  return useMutation({
    retry: false,
    mutationFn: (patch: PatchAdvancedChatPreferencesRequest) =>
      apiClient<PatchAdvancedChatPreferencesData>('/api/v1/advanced-chat-preferences', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    onMutate: (patch) => {
      const view = client.getQueryData<GetAdvancedChatViewData>(viewKey(sessionId ?? ''))?.view;
      apply(patch);
      return previousOf(view?.player_params, patch);
    },
    onError: (_error, _patch, previous) => {
      if (previous) apply(previous);
    },
  });
}
