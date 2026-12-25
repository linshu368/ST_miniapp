import type {
  AdminFeedbackCampaign,
  AdminFeedbackCampaignPreviewSample,
  ClientSurface,
  FeedbackCampaignStatus,
  FeedbackDeliveryStatus,
  FeedbackMatchedBy,
  FeedbackRespondResultStatus,
} from '@miniapp/shared';
import { toDbFunctionError } from '../../lib/db.js';

export interface CampaignWithStatsRow {
  id: string;
  name: string;
  title: string;
  body: string;
  placeholder: string;
  min_chars: number;
  max_chars: number;
  reward_credits: number;
  surfaces: ClientSurface[];
  target_tg_ids: string[];
  target_emails: string[];
  starts_at: string;
  ends_at: string | null;
  status: FeedbackCampaignStatus;
  published_at: string | null;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
  target_count: number | string;
  pending_count: number | string;
  shown_count: number | string;
  dismissed_count: number | string;
  submitted_count: number | string;
  total_credits_granted: number | string;
}

export interface RespondDbItem {
  campaign_id: string;
  status: FeedbackRespondResultStatus;
  credits: number;
  ledger_id?: string | null;
}

export interface ResolveTargetsRow {
  matched_count: number;
  unmatched_tg_ids: string[];
  unmatched_emails: string[];
  sample: AdminFeedbackCampaignPreviewSample[];
  fingerprint: string;
}

export interface PublishCampaignRow {
  campaign_id: string;
  matched_count: number;
  fingerprint: string;
  published_at: string;
}

export interface EndCampaignRow {
  campaign_id: string;
  status: 'ended';
  ended_at: string;
}

export interface DeliveryQueryRow {
  user_id: string;
  tg_id: string | null;
  email: string | null;
  matched_by: FeedbackMatchedBy;
  status: FeedbackDeliveryStatus;
  shown_surface: ClientSurface | null;
  shown_at: string | null;
  answer_text: string | null;
  submitted_at: string | null;
  credits: number | string;
}

export function mapCampaignRow(row: CampaignWithStatsRow): AdminFeedbackCampaign {
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    body: row.body,
    placeholder: row.placeholder,
    min_chars: Number(row.min_chars),
    max_chars: Number(row.max_chars),
    reward_credits: Number(row.reward_credits),
    surfaces: Array.isArray(row.surfaces) ? row.surfaces : [],
    target_tg_ids: Array.isArray(row.target_tg_ids) ? row.target_tg_ids : [],
    target_emails: Array.isArray(row.target_emails) ? row.target_emails : [],
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    status: row.status,
    published_at: row.published_at,
    ended_at: row.ended_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    stats: {
      target_count: Number(row.target_count) || 0,
      pending_count: Number(row.pending_count) || 0,
      shown_count: Number(row.shown_count) || 0,
      dismissed_count: Number(row.dismissed_count) || 0,
      submitted_count: Number(row.submitted_count) || 0,
      total_credits_granted: Number(row.total_credits_granted) || 0,
    },
  };
}

/** 将 Prisma P2010 拆回 PostgreSQL SQLSTATE 与原文，保留 Error 实例与原始 cause 供业务错误映射和日志记录。 */
export function rethrowDbError(cause: unknown): never {
  const mapped = toDbFunctionError(cause);
  if (mapped.code) {
    throw Object.assign(new Error(mapped.message, { cause }), {
      code: mapped.code,
      ...(mapped.details === undefined ? {} : { details: mapped.details }),
      ...(mapped.hint === undefined ? {} : { hint: mapped.hint }),
    });
  }
  throw cause;
}

export async function withDbError<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (cause) {
    rethrowDbError(cause);
  }
}
