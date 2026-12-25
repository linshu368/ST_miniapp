import { Prisma } from '@prisma/client';
import {
  FEEDBACK_CAMPAIGN_MAX_PER_POPUP,
  type AdminFeedbackCampaign,
  type AdminFeedbackCampaignInput,
  type AdminFeedbackCampaignPreviewSample,
  type AdminFeedbackCampaignPublishedUpdate,
  type AdminFeedbackDeliveryRow,
  type ClientSurface,
  type FeedbackCampaignPrompt,
  type FeedbackCampaignStatus,
  type FeedbackDeliveryStatus,
  type FeedbackMatchedBy,
  type FeedbackRespondResultStatus,
} from '@miniapp/shared';
import { callDbFunction, queryRestShapedRows } from '../../lib/db.js';

const SHOWN_TIMEOUT_MS = 3_000;
const MUTATION_TIMEOUT_MS = 10_000;
const ADMIN_READ_TIMEOUT_MS = 5_000;

interface CampaignWithStatsRow {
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

function mapCampaignRow(row: CampaignWithStatsRow): AdminFeedbackCampaign {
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

/** 查询当前账号在指定端上的待弹问卷（走部分索引 idx_feedback_campaign_deliveries_user_pending）。 */
export async function fetchPendingFeedbackCampaigns(
  userId: string,
  surface: ClientSurface,
  signal: AbortSignal
): Promise<FeedbackCampaignPrompt[]> {
  const rows = await queryRestShapedRows<FeedbackCampaignPrompt>(
    Prisma.sql`
      select c.id, c.title, c.body, c.placeholder, c.min_chars, c.max_chars, c.reward_credits
      from features.feedback_campaign_deliveries d
      join features.feedback_campaigns c on c.id = d.campaign_id
      where d.user_id = ${userId}::uuid
        and d.status = 'pending'
        and c.status = 'published'
        and c.starts_at <= now()
        and (c.ends_at is null or c.ends_at > now())
        and c.surfaces @> array[${surface}]::text[]
      order by c.published_at asc, c.id asc
      limit ${FEEDBACK_CAMPAIGN_MAX_PER_POPUP}
    `,
    signal
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    body: row.body,
    placeholder: row.placeholder,
    min_chars: Number(row.min_chars),
    max_chars: Number(row.max_chars),
    reward_credits: Number(row.reward_credits),
  }));
}

/** 条件认领本次即将展示的问卷：仅 pending 且仍在生效期、覆盖当前端的记录被标记为 shown。 */
export async function claimFeedbackCampaignsShownDb(
  userId: string,
  surface: ClientSurface,
  campaignIds: string[]
): Promise<string[]> {
  const rows = await queryRestShapedRows<{ campaign_id: string }>(
    Prisma.sql`
      update features.feedback_campaign_deliveries d
      set status = 'shown',
          shown_at = now(),
          shown_surface = ${surface}
      from features.feedback_campaigns c
      where d.campaign_id = c.id
        and d.user_id = ${userId}::uuid
        and d.campaign_id = any(${campaignIds}::uuid[])
        and d.status = 'pending'
        and c.status = 'published'
        and c.starts_at <= now()
        and (c.ends_at is null or c.ends_at > now())
        and c.surfaces @> array[${surface}]::text[]
      returning d.campaign_id
    `,
    AbortSignal.timeout(SHOWN_TIMEOUT_MS)
  );
  return rows.map((row) => row.campaign_id);
}

export interface RespondDbItem {
  campaign_id: string;
  status: FeedbackRespondResultStatus;
  credits: number;
  ledger_id?: string | null;
}

export async function respondFeedbackCampaignsDb(input: {
  userId: string;
  surface: ClientSurface;
  answers: Array<{ campaign_id: string; answer: string }>;
  dismissed: string[];
}): Promise<{ results: RespondDbItem[]; totalCredits: number }> {
  const { data, error } = await callDbFunction<
    Array<{ results: RespondDbItem[]; total_credits: number }>
  >(
    Prisma.sql`features.respond_feedback_campaigns(
      ${input.userId}::uuid,
      ${input.surface}::text,
      ${JSON.stringify(input.answers)}::jsonb,
      ${input.dismissed}::uuid[]
    )`,
    AbortSignal.timeout(MUTATION_TIMEOUT_MS)
  );
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : undefined;
  return {
    results: Array.isArray(row?.results) ? row.results : [],
    totalCredits: Number(row?.total_credits) || 0,
  };
}

const CAMPAIGN_STATS_BODY_SQL = Prisma.sql`
    c.id, c.name, c.title, c.body, c.placeholder, c.min_chars, c.max_chars,
    c.reward_credits, c.surfaces, c.target_tg_ids, c.target_emails,
    c.starts_at, c.ends_at, c.status, c.published_at, c.ended_at,
    c.created_at, c.updated_at,
    coalesce(ds.target_count, 0) as target_count,
    coalesce(ds.pending_count, 0) as pending_count,
    coalesce(ds.shown_count, 0) as shown_count,
    coalesce(ds.dismissed_count, 0) as dismissed_count,
    coalesce(ds.submitted_count, 0) as submitted_count,
    coalesce(ls.total_credits_granted, 0) as total_credits_granted
  from features.feedback_campaigns c
  left join lateral (
    select
      count(*)::int as target_count,
      count(*) filter (where d.status = 'pending')::int as pending_count,
      count(*) filter (where d.status = 'shown')::int as shown_count,
      count(*) filter (where d.status = 'dismissed')::int as dismissed_count,
      count(*) filter (where d.status = 'submitted')::int as submitted_count
    from features.feedback_campaign_deliveries d
    where d.campaign_id = c.id
  ) ds on true
  left join lateral (
    select coalesce(sum(wl.amount), 0)::numeric as total_credits_granted
    from features.feedback_campaign_responses r
    join billing.wallet_ledger wl on wl.id = r.wallet_ledger_id
    where r.campaign_id = c.id
  ) ls on true
`;

export async function listAdminFeedbackCampaignsDb(): Promise<AdminFeedbackCampaign[]> {
  const rows = await queryRestShapedRows<CampaignWithStatsRow>(
    Prisma.sql`
      select ${CAMPAIGN_STATS_BODY_SQL}
      order by c.created_at desc, c.id desc
      limit 200
    `,
    AbortSignal.timeout(ADMIN_READ_TIMEOUT_MS)
  );
  return rows.map(mapCampaignRow);
}

export async function getAdminFeedbackCampaignDb(
  id: string
): Promise<AdminFeedbackCampaign | null> {
  const rows = await queryRestShapedRows<CampaignWithStatsRow>(
    Prisma.sql`
      select ${CAMPAIGN_STATS_BODY_SQL}
      where c.id = ${id}::uuid
    `,
    AbortSignal.timeout(ADMIN_READ_TIMEOUT_MS)
  );
  return rows[0] ? mapCampaignRow(rows[0]) : null;
}

export async function createAdminFeedbackCampaignDb(
  input: AdminFeedbackCampaignInput,
  actorUserId: string
): Promise<string> {
  const rows = await queryRestShapedRows<{ id: string }>(
    Prisma.sql`
      insert into features.feedback_campaigns (
        name, title, body, placeholder, min_chars, max_chars,
        reward_credits, surfaces, target_tg_ids, target_emails,
        starts_at, ends_at, created_by
      ) values (
        ${input.name}, ${input.title}, ${input.body}, ${input.placeholder},
        ${input.min_chars}, ${input.max_chars}, ${input.reward_credits},
        ${input.surfaces}::text[], ${input.target_tg_ids}::text[], ${input.target_emails}::text[],
        coalesce(${input.starts_at ?? null}::timestamptz, now()),
        ${input.ends_at ?? null}::timestamptz,
        ${actorUserId}::uuid
      )
      returning id
    `,
    AbortSignal.timeout(MUTATION_TIMEOUT_MS)
  );
  return rows[0]!.id;
}

export async function updateDraftFeedbackCampaignDb(
  id: string,
  input: AdminFeedbackCampaignInput
): Promise<boolean> {
  const rows = await queryRestShapedRows<{ id: string }>(
    Prisma.sql`
      update features.feedback_campaigns
      set name = ${input.name},
          title = ${input.title},
          body = ${input.body},
          placeholder = ${input.placeholder},
          min_chars = ${input.min_chars},
          max_chars = ${input.max_chars},
          reward_credits = ${input.reward_credits},
          surfaces = ${input.surfaces}::text[],
          target_tg_ids = ${input.target_tg_ids}::text[],
          target_emails = ${input.target_emails}::text[],
          starts_at = coalesce(${input.starts_at ?? null}::timestamptz, starts_at),
          ends_at = ${input.ends_at ?? null}::timestamptz
      where id = ${id}::uuid
      returning id
    `,
    AbortSignal.timeout(MUTATION_TIMEOUT_MS)
  );
  return rows.length > 0;
}

export async function updatePublishedFeedbackCampaignDb(
  id: string,
  input: AdminFeedbackCampaignPublishedUpdate
): Promise<boolean> {
  const hasEndsAt = input.ends_at !== undefined;
  const rows = await queryRestShapedRows<{ id: string }>(
    Prisma.sql`
      update features.feedback_campaigns
      set name = coalesce(${input.name ?? null}::text, name),
          ends_at = case when ${hasEndsAt}::boolean then ${input.ends_at ?? null}::timestamptz else ends_at end
      where id = ${id}::uuid
      returning id
    `,
    AbortSignal.timeout(MUTATION_TIMEOUT_MS)
  );
  return rows.length > 0;
}

export async function deleteDraftFeedbackCampaignDb(
  id: string
): Promise<'deleted' | 'not_found' | 'not_draft'> {
  const existing = await queryRestShapedRows<{ status: FeedbackCampaignStatus }>(
    Prisma.sql`select status from features.feedback_campaigns where id = ${id}::uuid`,
    AbortSignal.timeout(ADMIN_READ_TIMEOUT_MS)
  );
  if (!existing[0]) return 'not_found';
  if (existing[0].status !== 'draft') return 'not_draft';
  const rows = await queryRestShapedRows<{ id: string }>(
    Prisma.sql`delete from features.feedback_campaigns where id = ${id}::uuid and status = 'draft' returning id`,
    AbortSignal.timeout(MUTATION_TIMEOUT_MS)
  );
  return rows.length > 0 ? 'deleted' : 'not_draft';
}

export async function resolveFeedbackTargetsDb(
  tgIds: string[],
  emails: string[]
): Promise<{
  matched_count: number;
  unmatched_tg_ids: string[];
  unmatched_emails: string[];
  sample: AdminFeedbackCampaignPreviewSample[];
  fingerprint: string;
}> {
  const { data, error } = await callDbFunction<
    Array<{
      matched_count: number;
      unmatched_tg_ids: string[];
      unmatched_emails: string[];
      sample: AdminFeedbackCampaignPreviewSample[];
      fingerprint: string;
    }>
  >(
    Prisma.sql`features.resolve_feedback_campaign_targets(${tgIds}::text[], ${emails}::text[])`,
    AbortSignal.timeout(MUTATION_TIMEOUT_MS)
  );
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : undefined;
  return {
    matched_count: Number(row?.matched_count) || 0,
    unmatched_tg_ids: Array.isArray(row?.unmatched_tg_ids) ? row.unmatched_tg_ids : [],
    unmatched_emails: Array.isArray(row?.unmatched_emails) ? row.unmatched_emails : [],
    sample: Array.isArray(row?.sample) ? row.sample : [],
    fingerprint: String(row?.fingerprint ?? ''),
  };
}

export async function publishFeedbackCampaignDb(
  id: string,
  actorUserId: string,
  expectedFingerprint: string
): Promise<{
  campaign_id: string;
  matched_count: number;
  fingerprint: string;
  published_at: string;
}> {
  const { data, error } = await callDbFunction<
    Array<{
      campaign_id: string;
      matched_count: number;
      fingerprint: string;
      published_at: string;
    }>
  >(
    Prisma.sql`features.publish_feedback_campaign(${id}::uuid, ${actorUserId}::uuid, ${expectedFingerprint}::text)`,
    AbortSignal.timeout(MUTATION_TIMEOUT_MS)
  );
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : undefined;
  if (!row) throw new Error('publish_feedback_campaign returned empty');
  return {
    campaign_id: row.campaign_id,
    matched_count: Number(row.matched_count) || 0,
    fingerprint: row.fingerprint,
    published_at: row.published_at,
  };
}

export async function endFeedbackCampaignDb(
  id: string,
  actorUserId: string
): Promise<{ campaign_id: string; status: 'ended'; ended_at: string }> {
  const { data, error } = await callDbFunction<
    Array<{ campaign_id: string; status: 'ended'; ended_at: string }>
  >(
    Prisma.sql`features.end_feedback_campaign(${id}::uuid, ${actorUserId}::uuid)`,
    AbortSignal.timeout(MUTATION_TIMEOUT_MS)
  );
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : undefined;
  if (!row) throw new Error('end_feedback_campaign returned empty');
  return {
    campaign_id: row.campaign_id,
    status: 'ended',
    ended_at: row.ended_at,
  };
}

interface DeliveryQueryRow {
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

export async function listAdminFeedbackDeliveriesDb(input: {
  campaignId: string;
  status?: FeedbackDeliveryStatus;
  query?: string;
  cursorUserId?: string;
  limit: number;
}): Promise<{ items: AdminFeedbackDeliveryRow[]; next_cursor: string | null }> {
  const q = input.query?.trim().toLowerCase() ?? '';
  const likePattern = q ? `%${q}%` : null;
  const rows = await queryRestShapedRows<DeliveryQueryRow>(
    Prisma.sql`
      select
        d.user_id,
        u.tg_id,
        au.email,
        d.matched_by,
        d.status,
        d.shown_surface,
        d.shown_at,
        r.answer_text,
        r.submitted_at,
        coalesce(wl.amount, 0)::numeric as credits
      from features.feedback_campaign_deliveries d
      join app_core.users u on u.id = d.user_id
      left join app_core.email_identities ei on ei.user_id = d.user_id
      left join auth.users au on au.id = ei.subject
      left join features.feedback_campaign_responses r
        on r.campaign_id = d.campaign_id and r.user_id = d.user_id
      left join billing.wallet_ledger wl on wl.id = r.wallet_ledger_id
      where d.campaign_id = ${input.campaignId}::uuid
        and (${input.status ?? null}::text is null or d.status = ${input.status ?? null}::text)
        and (${input.cursorUserId ?? null}::uuid is null or d.user_id > ${input.cursorUserId ?? null}::uuid)
        and (
          ${likePattern}::text is null
          or lower(coalesce(u.tg_id, '')) like ${likePattern}::text
          or lower(coalesce(au.email, '')) like ${likePattern}::text
        )
      order by d.user_id asc
      limit ${input.limit + 1}
    `,
    AbortSignal.timeout(ADMIN_READ_TIMEOUT_MS)
  );
  const hasMore = rows.length > input.limit;
  const sliced = hasMore ? rows.slice(0, input.limit) : rows;
  return {
    items: sliced.map((row) => ({
      user_id: row.user_id,
      tg_id: row.tg_id,
      email: row.email,
      matched_by: row.matched_by,
      status: row.status,
      shown_surface: row.shown_surface,
      shown_at: row.shown_at,
      answer_text: row.answer_text,
      submitted_at: row.submitted_at,
      credits: Number(row.credits) || 0,
    })),
    next_cursor: hasMore ? (sliced[sliced.length - 1]?.user_id ?? null) : null,
  };
}
