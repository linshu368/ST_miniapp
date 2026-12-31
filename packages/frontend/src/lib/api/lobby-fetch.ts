'use client';

import type { ApiResponse } from '@miniapp/shared';

import { getMobilePerformancePolicy } from '@/lib/mobile-performance';
import { createRequestId, timedFetch } from '@/lib/perf/request-timing';
import { isStandaloneSpaSurface } from '@/lib/policy/runtime-surface';

import { API_URL } from './client';
import type { RequestPriority } from './request-concurrency';

interface LobbyFetchOptions {
  signal?: AbortSignal;
  /** 与后端、代理的缓存头一致：顺序固定的列表和按 id 取的卡可以用 HTTP 缓存 */
  cacheable: boolean;
  priority?: RequestPriority;
}

/**
 * 大厅公开数据的唯一出口：经 Vercel 同源代理，不带任何用户凭据，所以不走 apiClient；
 * 仍占请求槽，避免与直连 Railway 旁路齐射。path 接在 /api/characters 后面。
 */
export async function fetchLobby<T>(
  path: string,
  { signal, cacheable, priority = 'critical' }: LobbyFetchOptions
): Promise<T> {
  // Backend publishes the same public data and cache headers; static Web/Android has no Next proxy.
  const endpoint = isStandaloneSpaSurface()
    ? `${API_URL}/api/characters${path}`
    : `/api/lobby-characters${path}`;
  const data = await timedFetch(
    endpoint,
    { ...(cacheable ? {} : { cache: 'no-store' as const }), credentials: 'omit', signal },
    {
      requestId: createRequestId(),
      priority,
      timeoutMs: getMobilePerformancePolicy().lobbyRequestTimeoutMs,
    },
    async (response) => {
      const json = (await response.json().catch((error: unknown) => {
        if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
        return null;
      })) as ApiResponse<T> | null;
      if (!response.ok || !json?.success)
        throw new Error(
          json && !json.success ? json.error.message : `API error: ${response.status}`
        );
      return json.data;
    }
  );
  // A late body must not overwrite cached cards after its total deadline expired.
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  return data;
}
