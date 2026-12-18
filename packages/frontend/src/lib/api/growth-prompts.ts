'use client';

import { useQuery, type QueryClient } from '@tanstack/react-query';
import type {
  GetGrowthPromptsData,
  GrowthPromptEvent,
  GrowthPromptKind,
  RecordGrowthPromptEventData,
  RecordReplyTourEventData,
  ReplyTourEvent,
  ReplyTourStep,
} from '@miniapp/shared';

import { apiClient } from './client';

export const growthPromptKeys = { all: ['growth-prompts'] as const };

/** 每次打开只取一次：轮数增量由本地累加，展示上限由服务端在 shown 时再判一次。 */
export function useGrowthPromptsQuery(enabled: boolean) {
  return useQuery({
    queryKey: growthPromptKeys.all,
    enabled,
    queryFn: ({ signal }) =>
      apiClient<GetGrowthPromptsData>('/api/growth/prompts', {
        signal,
        timeoutMs: 8_000,
        transportRetry: false,
        queuePriority: 'background',
      }),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
  });
}

/** 只为计数与统计，失败不影响界面；返回 null 表示没记上。 */
export function recordGrowthPromptEvent(
  kind: GrowthPromptKind,
  event: GrowthPromptEvent
): Promise<RecordGrowthPromptEventData | null> {
  return apiClient<RecordGrowthPromptEventData>('/api/growth/prompts/events', {
    method: 'POST',
    body: JSON.stringify({ kind, event }),
    timeoutMs: 5000,
    queuePriority: 'background',
  }).catch(() => null);
}

/** 后台回复引导的漏斗事件；shown 由服务端记"教过"。失败不重试，最多下次再教一次。 */
export function recordReplyTourEvent(
  event: ReplyTourEvent,
  step?: ReplyTourStep
): Promise<RecordReplyTourEventData | null> {
  return apiClient<RecordReplyTourEventData>('/api/growth/reply-tour/events', {
    method: 'POST',
    body: JSON.stringify(step ? { event, step } : { event }),
    timeoutMs: 5000,
    queuePriority: 'background',
  }).catch(() => null);
}

/** 引导出现后本次打开不再触发：缓存里直接清掉时机（下次打开由服务端标记决定） */
export function consumeReplyTour(client: QueryClient): void {
  client.setQueryData<GetGrowthPromptsData>(growthPromptKeys.all, (data) =>
    data ? { ...data, reply_tour: null } : data
  );
}
