import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ClientSurfaceSchema,
  FeedbackCampaignStatusSchema,
  FeedbackDeliveryStatusSchema,
  FeedbackMatchedBySchema,
  type AdminFeedbackCampaign,
  type AdminFeedbackCampaignEndData,
  type AdminFeedbackCampaignInput,
  type AdminFeedbackCampaignPreview,
  type AdminFeedbackCampaignPublishData,
  type AdminFeedbackCampaignPublishedUpdate,
  type AdminFeedbackDeliveriesData,
  type AdminFeedbackDeliveryRow,
  type FeedbackDeliveryStatus,
} from '@miniapp/shared';
import { z } from 'zod';
import { adminApiUrl, callAdminApi } from './adminHttp';

const READ_TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 25_000;

const CampaignStatsSchema = z.object({
  target_count: z.number(),
  pending_count: z.number(),
  shown_count: z.number(),
  dismissed_count: z.number(),
  submitted_count: z.number(),
  total_credits_granted: z.number(),
});

const AdminFeedbackCampaignSchema: z.ZodType<AdminFeedbackCampaign> = z.object({
  id: z.string().uuid(),
  name: z.string(),
  title: z.string(),
  body: z.string(),
  placeholder: z.string(),
  min_chars: z.number(),
  max_chars: z.number(),
  reward_credits: z.number(),
  surfaces: z.array(ClientSurfaceSchema),
  target_tg_ids: z.array(z.string()),
  target_emails: z.array(z.string()),
  starts_at: z.string(),
  ends_at: z.string().nullable(),
  status: FeedbackCampaignStatusSchema,
  published_at: z.string().nullable(),
  ended_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  stats: CampaignStatsSchema,
});

const AdminFeedbackCampaignListDataSchema = z.object({
  items: z.array(AdminFeedbackCampaignSchema),
});

const AdminFeedbackCampaignPreviewSchema: z.ZodType<AdminFeedbackCampaignPreview> = z.object({
  campaign_id: z.string().uuid(),
  matched_count: z.number(),
  unmatched_tg_ids: z.array(z.string()),
  unmatched_emails: z.array(z.string()),
  sample: z.array(
    z.object({
      user_id: z.string().uuid(),
      tg_id: z.string().nullable(),
      masked_email: z.string().nullable(),
      matched_by: FeedbackMatchedBySchema,
    })
  ),
  fingerprint: z.string(),
  max_cost_credits: z.number(),
});

const AdminFeedbackCampaignPublishDataSchema: z.ZodType<AdminFeedbackCampaignPublishData> =
  z.object({
    campaign_id: z.string().uuid(),
    matched_count: z.number(),
    fingerprint: z.string(),
    published_at: z.string(),
  });

const AdminFeedbackCampaignEndDataSchema: z.ZodType<AdminFeedbackCampaignEndData> = z.object({
  campaign_id: z.string().uuid(),
  status: z.literal('ended'),
  ended_at: z.string(),
});

const AdminFeedbackDeliveryRowSchema: z.ZodType<AdminFeedbackDeliveryRow> = z.object({
  user_id: z.string().uuid(),
  tg_id: z.string().nullable(),
  email: z.string().nullable(),
  matched_by: FeedbackMatchedBySchema,
  status: FeedbackDeliveryStatusSchema,
  shown_surface: ClientSurfaceSchema.nullable(),
  shown_at: z.string().nullable(),
  answer_text: z.string().nullable(),
  submitted_at: z.string().nullable(),
  credits: z.number(),
});

const AdminFeedbackDeliveriesDataSchema: z.ZodType<AdminFeedbackDeliveriesData> = z.object({
  items: z.array(AdminFeedbackDeliveryRowSchema),
  next_cursor: z.string().uuid().nullable(),
});

const DeleteResultSchema = z.object({ deleted: z.boolean() });

export async function listFeedbackCampaigns(
  client: SupabaseClient,
  apiBaseUrl: string
): Promise<AdminFeedbackCampaign[]> {
  const data = await callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, '/api/admin/feedback-campaigns'),
    { method: 'GET', timeoutMs: READ_TIMEOUT_MS },
    AdminFeedbackCampaignListDataSchema
  );
  return data.items;
}

export function getFeedbackCampaign(
  client: SupabaseClient,
  apiBaseUrl: string,
  id: string
): Promise<AdminFeedbackCampaign> {
  return callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, `/api/admin/feedback-campaigns/${encodeURIComponent(id)}`),
    { method: 'GET', timeoutMs: READ_TIMEOUT_MS },
    AdminFeedbackCampaignSchema
  );
}

export function createFeedbackCampaign(
  client: SupabaseClient,
  apiBaseUrl: string,
  input: AdminFeedbackCampaignInput
): Promise<AdminFeedbackCampaign> {
  return callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, '/api/admin/feedback-campaigns'),
    { method: 'POST', body: input, timeoutMs: WRITE_TIMEOUT_MS },
    AdminFeedbackCampaignSchema
  );
}

export function updateFeedbackCampaign(
  client: SupabaseClient,
  apiBaseUrl: string,
  id: string,
  input: AdminFeedbackCampaignInput | AdminFeedbackCampaignPublishedUpdate
): Promise<AdminFeedbackCampaign> {
  return callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, `/api/admin/feedback-campaigns/${encodeURIComponent(id)}`),
    { method: 'PUT', body: input, timeoutMs: WRITE_TIMEOUT_MS },
    AdminFeedbackCampaignSchema
  );
}

export async function deleteFeedbackCampaign(
  client: SupabaseClient,
  apiBaseUrl: string,
  id: string
): Promise<void> {
  await callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, `/api/admin/feedback-campaigns/${encodeURIComponent(id)}`),
    { method: 'DELETE', timeoutMs: WRITE_TIMEOUT_MS },
    DeleteResultSchema
  );
}

export function previewFeedbackCampaign(
  client: SupabaseClient,
  apiBaseUrl: string,
  id: string
): Promise<AdminFeedbackCampaignPreview> {
  return callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, `/api/admin/feedback-campaigns/${encodeURIComponent(id)}/preview`),
    { method: 'POST', timeoutMs: WRITE_TIMEOUT_MS },
    AdminFeedbackCampaignPreviewSchema
  );
}

export function publishFeedbackCampaign(
  client: SupabaseClient,
  apiBaseUrl: string,
  id: string,
  expectedFingerprint: string
): Promise<AdminFeedbackCampaignPublishData> {
  return callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, `/api/admin/feedback-campaigns/${encodeURIComponent(id)}/publish`),
    {
      method: 'POST',
      body: { expected_fingerprint: expectedFingerprint },
      timeoutMs: WRITE_TIMEOUT_MS,
    },
    AdminFeedbackCampaignPublishDataSchema
  );
}

export function endFeedbackCampaign(
  client: SupabaseClient,
  apiBaseUrl: string,
  id: string
): Promise<AdminFeedbackCampaignEndData> {
  return callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, `/api/admin/feedback-campaigns/${encodeURIComponent(id)}/end`),
    { method: 'POST', timeoutMs: WRITE_TIMEOUT_MS },
    AdminFeedbackCampaignEndDataSchema
  );
}

export function listFeedbackCampaignDeliveries(
  client: SupabaseClient,
  apiBaseUrl: string,
  id: string,
  options?: {
    status?: FeedbackDeliveryStatus;
    q?: string;
    cursor?: string;
    limit?: number;
  }
): Promise<AdminFeedbackDeliveriesData> {
  const params = new URLSearchParams();
  if (options?.status) params.set('status', options.status);
  if (options?.q) params.set('q', options.q);
  if (options?.cursor) params.set('cursor', options.cursor);
  if (options?.limit !== undefined) params.set('limit', String(options.limit));
  const qs = params.toString();
  return callAdminApi(
    client,
    adminApiUrl(
      apiBaseUrl,
      `/api/admin/feedback-campaigns/${encodeURIComponent(id)}/deliveries${qs ? `?${qs}` : ''}`
    ),
    { method: 'GET', timeoutMs: READ_TIMEOUT_MS },
    AdminFeedbackDeliveriesDataSchema
  );
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // 防止 Excel 公式注入（以 =/+/-/@ 开头时前置单引号）并按 RFC 4180 转义引号和换行。
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function formatFeedbackDeliveriesCsv(rows: readonly AdminFeedbackDeliveryRow[]): string {
  const header = [
    'user_id',
    'tg_id',
    'email',
    'matched_by',
    'status',
    'shown_surface',
    'shown_at',
    'submitted_at',
    'credits',
    'answer_text',
  ];
  const lines = [header.join(',')];
  for (const row of rows) {
    lines.push(
      [
        escapeCsvCell(row.user_id),
        escapeCsvCell(row.tg_id),
        escapeCsvCell(row.email),
        escapeCsvCell(row.matched_by),
        escapeCsvCell(row.status),
        escapeCsvCell(row.shown_surface),
        escapeCsvCell(row.shown_at),
        escapeCsvCell(row.submitted_at),
        escapeCsvCell(row.credits),
        escapeCsvCell(row.answer_text),
      ].join(',')
    );
  }
  return lines.join('\r\n');
}
