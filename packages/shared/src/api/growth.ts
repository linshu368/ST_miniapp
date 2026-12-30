import { z } from 'zod';

/** Legacy fields remain accepted; attribution trusts only signed Telegram start_param. */
export interface RecordMiniappEntryRequest {
  source_id?: string;
  start_param?: string;
}
export interface RecordMiniappEntryData {
  recorded: boolean;
  source_id: string | null;
}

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

export interface ExitRelayCardSummary {
  id: string;
  name: string;
  avatar_url: string;
  tags: string[];
}

// [EXP: stage3-2026-12-29-exit-card-relay]
export const PrepareExitCardRelayQuerySchema = z.object({
  current_character_id: z.string().uuid(),
});
export type PrepareExitCardRelayQuery = z.infer<typeof PrepareExitCardRelayQuerySchema>;

export interface PrepareExitCardRelayData {
  eligible: boolean;
  variant: 'control' | 'treatment' | null;
  min_turns: number;
  max_turns: number;
  cards: ExitRelayCardSummary[];
}

export const ExitCardRelayEventActionSchema = z.enum(['triggered', 'clicked_card', 'dismissed']);
export type ExitCardRelayEventAction = z.infer<typeof ExitCardRelayEventActionSchema>;

export const RecordExitCardRelayEventBodySchema = z.object({
  action: ExitCardRelayEventActionSchema,
  target_character_id: z.string().uuid().optional(),
});
export type RecordExitCardRelayEventBody = z.infer<typeof RecordExitCardRelayEventBodySchema>;

export interface RecordExitCardRelayEventData {
  recorded: boolean;
  variant: 'control' | 'treatment' | null;
}
