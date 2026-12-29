'use client';

import { useQuery } from '@tanstack/react-query';
import {
  StarterChipsResponseSchema,
  UserOnboardingSchema,
  type StarterChipsRequest,
} from '@miniapp/shared';
import { apiClient } from './client';

export function useOnboardingQuery(
  scope: string,
  enabled: boolean,
  options?: { immediate?: boolean }
) {
  return useQuery({
    queryKey: ['onboarding', scope],
    enabled,
    queryFn: async ({ signal }) =>
      UserOnboardingSchema.parse(
        await apiClient('/api/users/onboarding', {
          signal,
          timeoutMs: 5000,
          transportRetry: false,
          ...(options?.immediate ? {} : { queuePriority: 'background' as const }),
        })
      ),
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
  });
}

export function useStarterChipsQuery(input: StarterChipsRequest | null, enabled: boolean) {
  const cacheKey = input
    ? input.turn_index === 0
      ? ['starter-chips', 'opening', input.character_id]
      : ['starter-chips', 'msg', input.message_id]
    : ['starter-chips', 'idle'];

  return useQuery({
    queryKey: cacheKey,
    enabled: Boolean(enabled && input),
    queryFn: async ({ signal }) => {
      if (!input) return { chips: [] as string[] };
      return StarterChipsResponseSchema.parse(
        await apiClient('/api/v1/users/onboarding/starter-chips', {
          method: 'POST',
          body: JSON.stringify(input),
          signal,
          timeoutMs: 5000,
          transportRetry: false,
          queuePriority: 'background',
        })
      );
    },
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
  });
}
