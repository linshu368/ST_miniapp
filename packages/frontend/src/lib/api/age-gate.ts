'use client';

import { useQuery } from '@tanstack/react-query';
import { AGE_GATE_VERSION, type AgeGateStatus, type ConfirmAgeGateData } from '@miniapp/shared';

import { apiClient } from './client';

/** 本机没有确认记录时才问（每台设备最多一次），之后由本机记录决定。 */
export function useAgeGateStatus(enabled: boolean, scope: string) {
  return useQuery({
    queryKey: ['age-gate', scope] as const,
    enabled,
    queryFn: ({ signal }) =>
      apiClient<AgeGateStatus>('/api/users/age-gate', {
        signal,
        timeoutMs: 5000,
        transportRetry: false,
        queuePriority: 'background',
      }),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/** 记到账号上；失败返回 false，下次打开再补。 */
export function recordAgeGateConfirmation(): Promise<boolean> {
  return apiClient<ConfirmAgeGateData>('/api/users/age-gate', {
    method: 'POST',
    body: JSON.stringify({ version: AGE_GATE_VERSION }),
    timeoutMs: 5000,
    queuePriority: 'background',
  }).then(
    (data) => data.recorded,
    () => false
  );
}
