import {
  AdminFeedbackCampaignInputSchema,
  AdminFeedbackCampaignPublishedUpdateSchema,
  type AdminFeedbackCampaign,
  type AdminFeedbackCampaignEndData,
  type AdminFeedbackCampaignPreview,
  type AdminFeedbackCampaignPublishData,
  type AdminFeedbackDeliveriesData,
  type FeedbackDeliveryStatus,
} from '@miniapp/shared';
import {
  createAdminFeedbackCampaignDb,
  deleteDraftFeedbackCampaignDb,
  endFeedbackCampaignDb,
  getAdminFeedbackCampaignDb,
  listAdminFeedbackCampaignsDb,
  listAdminFeedbackDeliveriesDb,
  publishFeedbackCampaignDb,
  resolveFeedbackTargetsDb,
  updateDraftFeedbackCampaignDb,
  updatePublishedFeedbackCampaignDb,
} from './repository.js';

export class AdminFeedbackCampaignError extends Error {
  constructor(
    readonly statusCode: 400 | 404 | 409 | 422,
    readonly code: string,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = 'AdminFeedbackCampaignError';
  }
}

function errorMessageOf(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    return err.message;
  }
  return '';
}

function errorCodeOf(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  return '';
}

function mapAdminDbError(err: unknown): AdminFeedbackCampaignError | null {
  const msg = errorMessageOf(err);
  const code = errorCodeOf(err);
  if (code === 'P0002' || msg.includes('feedback_campaign_not_found')) {
    return new AdminFeedbackCampaignError(404, 'NOT_FOUND', '问卷不存在', { cause: err });
  }
  if (msg.includes('target_changed')) {
    return new AdminFeedbackCampaignError(
      409,
      'TARGET_CHANGED',
      '目标名单解析结果已变化，请重新预览后再发布',
      { cause: err }
    );
  }
  if (msg.includes('feedback_campaign_already_published')) {
    return new AdminFeedbackCampaignError(409, 'CONFLICT', '该问卷已发布，不能重复发布', {
      cause: err,
    });
  }
  if (msg.includes('feedback_campaign_not_published')) {
    return new AdminFeedbackCampaignError(409, 'CONFLICT', '只有进行中的问卷可以结束', {
      cause: err,
    });
  }
  if (msg.includes('feedback_campaign_no_targets')) {
    return new AdminFeedbackCampaignError(422, 'NO_TARGETS', '目标名单未匹配到任何有效账号', {
      cause: err,
    });
  }
  if (msg.includes('feedback_campaign_frozen') || msg.includes('feedback_campaign_ended')) {
    return new AdminFeedbackCampaignError(
      422,
      'CAMPAIGN_FROZEN',
      '发布后不可修改标题、正文、字数、奖励、投放端或名单',
      { cause: err }
    );
  }
  if (code === '23514') {
    return new AdminFeedbackCampaignError(
      400,
      'BAD_REQUEST',
      '问卷字段不满足约束（请检查时间或字数区间）',
      {
        cause: err,
      }
    );
  }
  return null;
}

export async function listAdminFeedbackCampaigns(): Promise<AdminFeedbackCampaign[]> {
  return listAdminFeedbackCampaignsDb();
}

export async function getAdminFeedbackCampaign(id: string): Promise<AdminFeedbackCampaign> {
  const item = await getAdminFeedbackCampaignDb(id);
  if (!item) throw new AdminFeedbackCampaignError(404, 'NOT_FOUND', '问卷不存在');
  return item;
}

export async function createAdminFeedbackCampaign(
  body: unknown,
  actorUserId: string
): Promise<AdminFeedbackCampaign> {
  const parsed = AdminFeedbackCampaignInputSchema.safeParse(body);
  if (!parsed.success) {
    throw new AdminFeedbackCampaignError(
      400,
      'BAD_REQUEST',
      parsed.error.issues[0]?.message ?? '问卷参数无效'
    );
  }
  try {
    const id = await createAdminFeedbackCampaignDb(parsed.data, actorUserId);
    return await getAdminFeedbackCampaign(id);
  } catch (err) {
    const mapped = mapAdminDbError(err);
    if (mapped) throw mapped;
    throw err;
  }
}

export async function updateAdminFeedbackCampaign(
  id: string,
  body: unknown
): Promise<AdminFeedbackCampaign> {
  const existing = await getAdminFeedbackCampaign(id);
  if (existing.status === 'draft') {
    const parsed = AdminFeedbackCampaignInputSchema.safeParse(body);
    if (!parsed.success) {
      throw new AdminFeedbackCampaignError(
        400,
        'BAD_REQUEST',
        parsed.error.issues[0]?.message ?? '问卷参数无效'
      );
    }
    try {
      const updated = await updateDraftFeedbackCampaignDb(id, parsed.data);
      if (!updated) throw new AdminFeedbackCampaignError(404, 'NOT_FOUND', '问卷不存在');
      return await getAdminFeedbackCampaign(id);
    } catch (err) {
      const mapped = mapAdminDbError(err);
      if (mapped) throw mapped;
      throw err;
    }
  }

  // 发布后仅允许修改 name 与 ends_at；若传入了任何其他字段（如 title/body/reward_credits/surfaces/名单），直接 422 拒绝。
  const parsed = AdminFeedbackCampaignPublishedUpdateSchema.safeParse(body);
  if (!parsed.success) {
    const hasUnrecognized = parsed.error.issues.some((i) => i.code === 'unrecognized_keys');
    if (hasUnrecognized) {
      throw new AdminFeedbackCampaignError(
        422,
        'CAMPAIGN_FROZEN',
        '发布后不可修改标题、正文、字数、奖励、投放端或名单，只允许修改内部名称与截止时间'
      );
    }
    throw new AdminFeedbackCampaignError(
      400,
      'BAD_REQUEST',
      parsed.error.issues[0]?.message ?? '参数无效'
    );
  }
  try {
    const updated = await updatePublishedFeedbackCampaignDb(id, parsed.data);
    if (!updated) throw new AdminFeedbackCampaignError(404, 'NOT_FOUND', '问卷不存在');
    return await getAdminFeedbackCampaign(id);
  } catch (err) {
    const mapped = mapAdminDbError(err);
    if (mapped) throw mapped;
    throw err;
  }
}

export async function deleteAdminFeedbackCampaign(id: string): Promise<void> {
  const outcome = await deleteDraftFeedbackCampaignDb(id);
  if (outcome === 'not_found') {
    throw new AdminFeedbackCampaignError(404, 'NOT_FOUND', '问卷不存在');
  }
  if (outcome === 'not_draft') {
    throw new AdminFeedbackCampaignError(422, 'CAMPAIGN_FROZEN', '已发布或已结束的问卷不可删除');
  }
}

export async function previewAdminFeedbackCampaign(
  id: string
): Promise<AdminFeedbackCampaignPreview> {
  const campaign = await getAdminFeedbackCampaign(id);
  const resolved = await resolveFeedbackTargetsDb(campaign.target_tg_ids, campaign.target_emails);
  return {
    campaign_id: campaign.id,
    matched_count: resolved.matched_count,
    unmatched_tg_ids: resolved.unmatched_tg_ids,
    unmatched_emails: resolved.unmatched_emails,
    sample: resolved.sample,
    fingerprint: resolved.fingerprint,
    max_cost_credits: resolved.matched_count * campaign.reward_credits,
  };
}

export async function publishAdminFeedbackCampaign(
  id: string,
  actorUserId: string,
  expectedFingerprint: string
): Promise<AdminFeedbackCampaignPublishData> {
  try {
    return await publishFeedbackCampaignDb(id, actorUserId, expectedFingerprint);
  } catch (err) {
    const mapped = mapAdminDbError(err);
    if (mapped) throw mapped;
    throw err;
  }
}

export async function endAdminFeedbackCampaign(
  id: string,
  actorUserId: string
): Promise<AdminFeedbackCampaignEndData> {
  try {
    return await endFeedbackCampaignDb(id, actorUserId);
  } catch (err) {
    const mapped = mapAdminDbError(err);
    if (mapped) throw mapped;
    throw err;
  }
}

export async function listAdminFeedbackDeliveries(input: {
  campaignId: string;
  status?: FeedbackDeliveryStatus;
  query?: string;
  cursorUserId?: string;
  limit: number;
}): Promise<AdminFeedbackDeliveriesData> {
  await getAdminFeedbackCampaign(input.campaignId);
  return listAdminFeedbackDeliveriesDb(input);
}
