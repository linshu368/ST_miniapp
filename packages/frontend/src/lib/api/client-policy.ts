import { useQuery } from '@tanstack/react-query';
import {
  ClientPolicySchema,
  LegacyClientPolicySchema,
  type ClientPolicy,
  type ClientSurface,
} from '@miniapp/shared';
import { SURFACE_DEFAULT_POLICIES } from '@/lib/policy/defaults';
import { apiClient, ApiClientError } from './client';

export function parseClientPolicyResponse(raw: unknown, surface: ClientSurface): ClientPolicy {
  const full = ClientPolicySchema.safeParse(raw);
  if (full.success) return full.data;
  const legacy = LegacyClientPolicySchema.parse(raw);
  const fallback = SURFACE_DEFAULT_POLICIES[surface];
  return {
    ...fallback,
    ...legacy,
    features: {
      ...fallback.features,
      'auth.email': { state: legacy.authentication.email ? 'enabled' : 'hidden' },
      'auth.telegram': { state: legacy.authentication.telegram ? 'enabled' : 'hidden' },
      'payment.checkout': legacy.web_checkout
        ? { state: 'enabled' }
        : { state: 'disabled', reason: '支付功能暂未开放' },
    },
  };
}

export function useClientPolicy(surface: ClientSurface) {
  return useQuery({
    queryKey: ['client-policy', 2, surface],
    queryFn: async ({ signal }) => {
      try {
        const raw = await apiClient(`/api/client-policy?surface=${surface}&schema_version=2`, {
          signal,
          auth: 'public',
          queuePriority: 'background',
        });
        return parseClientPolicyResponse(raw, surface);
      } catch (error) {
        // 滚动发布期间若前端早于后端上线，回落到 schema_version=1 兼容旧后端。
        if (error instanceof ApiClientError && error.status === 400) {
          const raw = await apiClient(`/api/client-policy?surface=${surface}&schema_version=1`, {
            signal,
            auth: 'public',
            queuePriority: 'background',
          });
          return parseClientPolicyResponse(raw, surface);
        }
        throw error;
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
}
