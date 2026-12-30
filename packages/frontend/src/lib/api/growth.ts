import { useQuery } from '@tanstack/react-query';
import type {
  PrepareExitCardRelayData,
  RecordExitCardRelayEventBody,
  RecordExitCardRelayEventData,
  RecordMiniappEntryData,
  RecordTelegramPmPermissionData,
  TelegramPmPromptStatus,
} from '@miniapp/shared';
import { apiClient } from './client';

export function recordMiniappEntry(sourceId?: string) {
  return apiClient<RecordMiniappEntryData>('/api/growth/miniapp-entry', {
    method: 'POST',
    body: JSON.stringify({ source_id: sourceId }),
  });
}

export function recordTelegramPmPermission(status: TelegramPmPromptStatus) {
  return apiClient<RecordTelegramPmPermissionData>('/api/growth/telegram-pm-permission', {
    method: 'POST',
    body: JSON.stringify({ status }),
  });
}

// [EXP: stage3-2026-12-29-exit-card-relay]
export function prepareExitCardRelay(currentCharacterId: string) {
  const qs = new URLSearchParams({ current_character_id: currentCharacterId }).toString();
  return apiClient<PrepareExitCardRelayData>(`/api/growth/exit-card-relay?${qs}`);
}

export function usePrepareExitCardRelayQuery(currentCharacterId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['growth', 'exit-card-relay', currentCharacterId] as const,
    queryFn: () => prepareExitCardRelay(currentCharacterId),
    enabled: Boolean(enabled && currentCharacterId),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function recordExitCardRelayEvent(body: RecordExitCardRelayEventBody) {
  return apiClient<RecordExitCardRelayEventData>('/api/growth/exit-card-relay/events', {
    method: 'POST',
    body: JSON.stringify(body),
    keepalive: true,
  });
}
