'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ADVANCED_ASSIST_TIMEOUT_MS,
  SetAdvancedVisibilitySchema,
  type AdvancedCardContent,
  type AssistAdvancedCardData,
  type AssistAdvancedCardRequest,
  type GetAdvancedCardData,
  type ImportAdvancedCardData,
  type PublishAdvancedCardRequest,
  type SetAdvancedVisibilityRequest,
  type TransferAdvancedImageData,
} from '@miniapp/shared';
import { accountScope } from '@/lib/auth/session';
import { apiClient } from './client';
import { creatorCharacterKeys } from './creator-characters';
import { favoriteKeys } from './favorites';

export const advancedCardKeys = {
  detail: (id: string, user = accountScope()) => ['advanced-cards', user, 'detail', id] as const,
};
const cardPath = (id: string) => `/api/advanced-cards/${encodeURIComponent(id)}`;

/** 同一个 id 重放得到同一张卡，所以可以按 GET 的规则重试断网。 */
export function importAdvancedCard(id: string, raw: Record<string, unknown>) {
  return apiClient<ImportAdvancedCardData>('/api/advanced-cards/import', {
    method: 'POST',
    body: JSON.stringify({ id, raw }),
    timeoutMs: 60_000,
    idempotent: true,
  });
}

export function transferAdvancedImage(id: string, url: string) {
  return apiClient<TransferAdvancedImageData>(`${cardPath(id)}/image-transfers`, {
    method: 'POST',
    body: JSON.stringify({ url }),
    timeoutMs: 60_000,
    idempotent: true,
  });
}

/** 重放由修订号和内容指纹去重。 */
export function saveAdvancedCard(id: string, revision: number, content: AdvancedCardContent) {
  return apiClient<GetAdvancedCardData>(cardPath(id), {
    method: 'PATCH',
    body: JSON.stringify({ expected_revision: revision, content }),
    timeoutMs: 60_000,
    idempotent: true,
  });
}

/** 只返回改好的内容，存不存由编辑页决定。每次都要重新生成，断了不自动重试。 */
export function assistAdvancedCard(
  id: string,
  body: AssistAdvancedCardRequest,
  signal: AbortSignal
) {
  return apiClient<AssistAdvancedCardData>(`${cardPath(id)}/assist`, {
    method: 'POST',
    body: JSON.stringify(body),
    timeoutMs: ADVANCED_ASSIST_TIMEOUT_MS,
    signal,
  });
}

/** 同一个 id 重放得到同一张卡。 */
export function createAdvancedCard(id: string) {
  return apiClient<GetAdvancedCardData>('/api/advanced-cards', {
    method: 'POST',
    body: JSON.stringify({ id }),
    timeoutMs: 30_000,
    idempotent: true,
  });
}

export function fetchAdvancedCard(id: string) {
  return apiClient<GetAdvancedCardData>(cardPath(id), { queuePriority: 'critical' });
}

export function useAdvancedCardQuery(id: string) {
  return useQuery({
    queryKey: advancedCardKeys.detail(id),
    queryFn: ({ signal }) =>
      apiClient<GetAdvancedCardData>(cardPath(id), { signal, queuePriority: 'critical' }),
    staleTime: 30_000,
  });
}

function useAdvancedCardChanged() {
  const client = useQueryClient();
  return (data: GetAdvancedCardData) => {
    client.setQueryData(advancedCardKeys.detail(data.card.id), data);
    void client.invalidateQueries({ queryKey: creatorCharacterKeys.list() });
    void client.invalidateQueries({ queryKey: ['characters'] });
    void client.invalidateQueries({ queryKey: favoriteKeys.all });
  };
}

export function usePublishAdvancedCardMutation() {
  const onSuccess = useAdvancedCardChanged();
  return useMutation({
    retry: false,
    mutationFn: ({ id, body }: { id: string; body: PublishAdvancedCardRequest }) =>
      apiClient<GetAdvancedCardData>(`${cardPath(id)}/publish`, {
        method: 'POST',
        body: JSON.stringify(body),
        timeoutMs: 75_000,
      }),
    onSuccess,
  });
}

export function useSetAdvancedVisibilityMutation() {
  const onSuccess = useAdvancedCardChanged();
  return useMutation({
    retry: false,
    mutationFn: ({ id, body }: { id: string; body: SetAdvancedVisibilityRequest }) =>
      apiClient<GetAdvancedCardData>(`${cardPath(id)}/visibility`, {
        method: 'PUT',
        body: JSON.stringify(SetAdvancedVisibilitySchema.parse(body)),
        timeoutMs: 75_000,
      }),
    onSuccess,
  });
}
