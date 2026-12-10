import { z } from 'zod';

/** Legacy fields remain accepted; attribution trusts only signed Telegram start_param. */
export interface RecordMiniappEntryRequest {
  source_id?: string;
  start_param?: string;
}
export interface RecordMiniappEntryData {
  recorded: boolean;
  source_id: string | null;
  eligibility?: 'new' | 'existing' | 'unknown';
  converted?: boolean;
}
export type RecordMujianEntryData = RecordMiniappEntryData;

export const TelegramPmPromptStatusSchema = z.enum(['allowed', 'cancelled', 'failed']);
export type TelegramPmPromptStatus = z.infer<typeof TelegramPmPromptStatusSchema>;

export const RecordTelegramPmPermissionBodySchema = z.object({
  status: TelegramPmPromptStatusSchema,
});
export type RecordTelegramPmPermissionBody = z.infer<typeof RecordTelegramPmPermissionBodySchema>;

export interface RecordTelegramPmPermissionData {
  recorded: boolean;
  allows_write_to_pm: boolean;
}
