import { useQuery } from '@tanstack/react-query';
import { ClientPolicySchema, type ClientSurface } from '@miniapp/shared';
import { apiClient } from './client';

export function useClientPolicy(surface: ClientSurface) {
  return useQuery({
    queryKey: ['client-policy', 1, surface],
    queryFn: async ({ signal }) =>
      ClientPolicySchema.parse(
        await apiClient(`/api/client-policy?surface=${surface}&schema_version=1`, {
          signal,
          auth: 'public',
        })
      ),
    staleTime: 30_000,
    retry: false,
  });
}
