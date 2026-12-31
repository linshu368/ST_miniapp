'use client';

import { useQuery, type QueryClient } from '@tanstack/react-query';
import { CreatorAnalyticsDataSchema, type CreatorAnalyticsQuery } from '@miniapp/shared';
import { accountScope } from '@/lib/auth/session';
import { apiClient } from './client';

async function fetchCreatorAnalytics(input: Partial<CreatorAnalyticsQuery>, signal?: AbortSignal) {
  const params = new URLSearchParams();
  Object.entries(input).forEach(([key, value]) => {
    if (value !== undefined) params.set(key, String(value));
  });
  const data = CreatorAnalyticsDataSchema.parse(
    await apiClient<unknown>(`/api/creator/analytics?${params}`, {
      signal,
      timeoutMs: 30_000,
      queuePriority: !input.section || input.section === 'overview' ? 'critical' : 'normal',
    })
  );
  if (data.section !== (input.section ?? 'overview')) throw new Error('创作数据未正确加载');
  return data;
}

export function prefetchCreatorAnalyticsOverview(queryClient: QueryClient): Promise<void> {
  const identity = accountScope();
  const input: Partial<CreatorAnalyticsQuery> = {
    period: 'all',
    character_id: undefined,
    sort: 'players',
    section: 'overview',
  };
  return queryClient
    .prefetchQuery({
      queryKey: ['creator-analytics', identity, input],
      queryFn: ({ signal }) => fetchCreatorAnalytics(input, signal),
      staleTime: 30_000,
    })
    .catch(() => undefined);
}

export function useCreatorAnalyticsQuery(input: Partial<CreatorAnalyticsQuery>, enabled = true) {
  const identity = accountScope();
  return useQuery({
    queryKey: ['creator-analytics', identity, input],
    queryFn: ({ signal }) => fetchCreatorAnalytics(input, signal),
    // A sort change only reorders works. Keep the same author's reporting scope on screen.
    placeholderData: (previousData, previousQuery) => {
      const previous = previousQuery?.queryKey[2] as Partial<CreatorAnalyticsQuery> | undefined;
      return previousQuery?.queryKey[1] === identity &&
        input.section === 'overview' &&
        previous?.section === 'overview' &&
        previous.period === input.period &&
        previous.character_id === input.character_id &&
        previous.as_of === input.as_of
        ? previousData
        : undefined;
    },
    enabled,
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}
