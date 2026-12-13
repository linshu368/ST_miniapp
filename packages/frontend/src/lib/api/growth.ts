import type {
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
