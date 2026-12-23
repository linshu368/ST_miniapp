'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ListProsePresetsData,
  SaveProsePresetData,
  SaveProsePresetRequest,
} from '@miniapp/shared';
import { apiClient } from './client';
import { generationConfigKeys } from './generation-config';
import { userSettingsKeys } from './settings';

/**
 * 文风偏好多套：同时只用一套，用的那套就是生成时的文风偏好（服务端同事务写回 pref_custom_instructions），
 * 所以切换、改原文后设置和生成配置的缓存都要刷新。
 */
export const prosePresetKeys = {
  all: ['prose-presets'] as const,
};

const URL = '/api/v1/prose-presets';

export function useProsePresetsQuery(enabled = true) {
  return useQuery({
    queryKey: prosePresetKeys.all,
    enabled,
    queryFn: ({ signal }) => apiClient<ListProsePresetsData>(URL, { signal }),
    staleTime: 60_000,
  });
}

function useAfterWrite() {
  const client = useQueryClient();
  return (presets?: ListProsePresetsData) => {
    if (presets) client.setQueryData(prosePresetKeys.all, presets);
    else void client.invalidateQueries({ queryKey: prosePresetKeys.all });
    void client.invalidateQueries({ queryKey: userSettingsKeys.all });
    void client.invalidateQueries({ queryKey: generationConfigKeys.detail });
  };
}

/** 不传 id 新建；传 id 改名字和原文。 */
export function useSaveProsePresetMutation() {
  const after = useAfterWrite();
  return useMutation({
    retry: false,
    mutationFn: ({ id, body }: { id?: string; body: SaveProsePresetRequest }) =>
      apiClient<SaveProsePresetData>(id ? `${URL}/${encodeURIComponent(id)}` : URL, {
        method: id ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      }),
    onSuccess: () => after(),
  });
}

/** presetId 为 null = 都不用。 */
export function useActivateProsePresetMutation() {
  const after = useAfterWrite();
  return useMutation({
    retry: false,
    mutationFn: (presetId: string | null) =>
      apiClient<ListProsePresetsData>(`${URL}/activate`, {
        method: 'POST',
        body: JSON.stringify({ preset_id: presetId }),
      }),
    onSuccess: (data) => after(data),
  });
}

export function useDeleteProsePresetMutation() {
  const after = useAfterWrite();
  return useMutation({
    retry: false,
    mutationFn: (id: string) =>
      apiClient<ListProsePresetsData>(`${URL}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: (data) => after(data),
  });
}
