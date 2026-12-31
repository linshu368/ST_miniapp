'use client';

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  AdvancedChatView,
  AdvancedWorldBookEntry,
  GetAdvancedChatViewData,
  PatchAdvancedChatPreferencesData,
  PatchAdvancedChatPreferencesRequest,
  PatchAdvancedChatSettingsData,
  PatchAdvancedChatSettingsRequest,
  PutAdvancedChatWorldBookData,
} from '@miniapp/shared';
import { apiClient } from './client';

const viewsKey = ['conversations', 'advanced-view'] as const;
const viewKey = (sessionId: string) => [...viewsKey, sessionId] as const;

/** 作者改过草稿后再进试聊：还没开始的对话要按新内容显示。 */
export function forgetAdvancedChatViews(client: QueryClient): void {
  client.removeQueries({ queryKey: viewsKey });
}

/** MOD 开关、取舍变了：正开着的对话马上换样子，别的下次打开再取。 */
export function refreshAdvancedChatViews(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: viewsKey });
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
      return previousOf(view?.settings, patch);
    },
    onError: (_error, _patch, previous) => {
      if (previous) apply(previous);
    },
  });
}

/** 这段对话单独的世界书，整份替换，规则同上。 */
export function useSaveAdvancedChatWorldBook(sessionId: string | null) {
  const client = useQueryClient();
  const key = viewKey(sessionId ?? '');
  const apply = (world_book: AdvancedWorldBookEntry[]) =>
    patchViews(client, key, (view) => ({ ...view, world_book }));
  return useMutation({
    retry: false,
    mutationFn: (entries: AdvancedWorldBookEntry[]) =>
      apiClient<PutAdvancedChatWorldBookData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId!)}/advanced-world-book`,
        { method: 'PUT', body: JSON.stringify({ entries }) }
      ),
    onMutate: (entries) => {
      const previous = client.getQueryData<GetAdvancedChatViewData>(key)?.view.world_book;
      apply(entries);
      return previous;
    },
    onError: (_error, _entries, previous) => {
      if (previous) apply(previous);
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
