import { useQuery } from '@tanstack/react-query';
import {
  ClientPolicySchema,
  LegacyClientPolicySchema,
  type ClientPolicy,
  type ClientSurface,
} from '@miniapp/shared';
import { SURFACE_DEFAULT_POLICIES } from '@/lib/policy/defaults';
import { apiClient } from './client';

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
    queryKey: ['client-policy', 1, surface],
    queryFn: async ({ signal }) =>
      parseClientPolicyResponse(
        await apiClient(`/api/client-policy?surface=${surface}&schema_version=1`, {
          signal,
          auth: 'public',
        }),
        surface
      ),
    staleTime: 30_000,
    retry: false,
  });
}
