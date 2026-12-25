import { z } from 'zod';
import { ClientSurfaceSchema, type ClientSurface } from './client-policy.js';

export const FEEDBACK_CAMPAIGN_MAX_PER_POPUP = 5;
export const FEEDBACK_REWARD_MAX = 1000;
export const FEEDBACK_ANSWER_MAX = 2000;
export const FEEDBACK_TARGET_MAX = 5000;

export const FeedbackCampaignStatusSchema = z.enum(['draft', 'published', 'ended']);
export type FeedbackCampaignStatus = z.infer<typeof FeedbackCampaignStatusSchema>;

export const FeedbackDeliveryStatusSchema = z.enum(['pending', 'shown', 'dismissed', 'submitted']);
export type FeedbackDeliveryStatus = z.infer<typeof FeedbackDeliveryStatusSchema>;

export const FeedbackMatchedBySchema = z.enum(['tg_id', 'email']);
export type FeedbackMatchedBy = z.infer<typeof FeedbackMatchedBySchema>;

export const FeedbackRespondResultStatusSchema = z.enum([
  'submitted',
  'already_submitted',
  'closed',
]);
export type FeedbackRespondResultStatus = z.infer<typeof FeedbackRespondResultStatusSchema>;

/** 用户侧待弹问卷条目（不含运营内部名称、目标名单等后台字段）。 */
export interface FeedbackCampaignPrompt {
  id: string;
  title: string;
  body: string;
  placeholder: string;
  min_chars: number;
  max_chars: number;
  reward_credits: number;
}

export const ClaimFeedbackShownRequestSchema = z
  .object({
    surface: ClientSurfaceSchema,
    campaign_ids: z
      .array(z.string().uuid())
      .min(1)
      .max(FEEDBACK_CAMPAIGN_MAX_PER_POPUP)
      .refine((ids) => new Set(ids).size === ids.length, 'campaign_ids 不能重复'),
  })
  .strict();
export type ClaimFeedbackShownRequest = z.infer<typeof ClaimFeedbackShownRequestSchema>;

export interface ClaimFeedbackShownData {
  claimed_ids: string[];
}

export const FeedbackAnswerInputSchema = z
  .object({
    campaign_id: z.string().uuid(),
    answer: z.string().max(FEEDBACK_ANSWER_MAX),
  })
  .strict();

export const RespondFeedbackCampaignsRequestSchema = z
  .object({
    surface: ClientSurfaceSchema,
    answers: z.array(FeedbackAnswerInputSchema).max(FEEDBACK_CAMPAIGN_MAX_PER_POPUP).default([]),
    dismissed: z.array(z.string().uuid()).max(FEEDBACK_CAMPAIGN_MAX_PER_POPUP).default([]),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.answers.length === 0 && value.dismissed.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'answers 和 dismissed 不能同时为空',
      });
    }
    const answerIds = new Set<string>();
    for (const item of value.answers) {
      if (answerIds.has(item.campaign_id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'answers 中存在重复的 campaign_id',
        });
        break;
      }
      answerIds.add(item.campaign_id);
    }
    const dismissIds = new Set<string>();
    for (const id of value.dismissed) {
      if (dismissIds.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'dismissed 中存在重复的 campaign_id',
        });
        break;
      }
      if (answerIds.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: '同一 campaign_id 不能同时出现在 answers 与 dismissed',
        });
        break;
      }
      dismissIds.add(id);
    }
  });
export type RespondFeedbackCampaignsRequest = z.infer<typeof RespondFeedbackCampaignsRequestSchema>;

export interface RespondFeedbackCampaignItemResult {
  campaign_id: string;
  status: FeedbackRespondResultStatus;
  credits: number;
}

export interface RespondFeedbackCampaignsData {
  results: RespondFeedbackCampaignItemResult[];
  total_credits: number;
}

const IsoDatetimeSchema = z.string().datetime({ offset: true });

export const AdminFeedbackCampaignInputSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    title: z.string().trim().min(1).max(40),
    body: z.string().trim().min(1).max(FEEDBACK_ANSWER_MAX),
    placeholder: z.string().max(60).default(''),
    min_chars: z.number().int().min(1).max(FEEDBACK_ANSWER_MAX).default(2),
    max_chars: z.number().int().min(1).max(FEEDBACK_ANSWER_MAX).default(500),
    reward_credits: z.number().int().min(0).max(FEEDBACK_REWARD_MAX).default(0),
    surfaces: z
      .array(ClientSurfaceSchema)
      .min(1)
      .refine((items) => new Set(items).size === items.length, '投放端不能重复'),
    target_tg_ids: z.array(z.string().trim().min(1).max(32)).default([]),
    target_emails: z.array(z.string().trim().toLowerCase().email().max(254)).default([]),
    starts_at: IsoDatetimeSchema.optional(),
    ends_at: IsoDatetimeSchema.nullable().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.max_chars < value.min_chars) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['max_chars'],
        message: '最大字数不能小于最小字数',
      });
    }
    const targetTotal = value.target_tg_ids.length + value.target_emails.length;
    if (targetTotal < 1 || targetTotal > FEEDBACK_TARGET_MAX) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['target_tg_ids'],
        message: `目标用户总数需在 1 到 ${FEEDBACK_TARGET_MAX} 之间`,
      });
    }
    if (
      value.starts_at &&
      value.ends_at &&
      Date.parse(value.ends_at) <= Date.parse(value.starts_at)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ends_at'],
        message: '截止时间必须晚于开始时间',
      });
    }
  });
export type AdminFeedbackCampaignInput = z.infer<typeof AdminFeedbackCampaignInputSchema>;

/** 已发布或已结束问卷只允许修改内部名称与截止时间。 */
export const AdminFeedbackCampaignPublishedUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    ends_at: IsoDatetimeSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (value) => value.name !== undefined || value.ends_at !== undefined,
    '至少提供 name 或 ends_at'
  );
export type AdminFeedbackCampaignPublishedUpdate = z.infer<
  typeof AdminFeedbackCampaignPublishedUpdateSchema
>;

export const AdminFeedbackCampaignPublishRequestSchema = z
  .object({
    expected_fingerprint: z.string().regex(/^[a-f0-9]{32}$/),
  })
  .strict();
export type AdminFeedbackCampaignPublishRequest = z.infer<
  typeof AdminFeedbackCampaignPublishRequestSchema
>;

export interface AdminFeedbackCampaignStats {
  target_count: number;
  pending_count: number;
  shown_count: number;
  dismissed_count: number;
  submitted_count: number;
  total_credits_granted: number;
}

export interface AdminFeedbackCampaign {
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
  stats: AdminFeedbackCampaignStats;
}

export interface AdminFeedbackCampaignPreviewSample {
  user_id: string;
  tg_id: string | null;
  masked_email: string | null;
  matched_by: FeedbackMatchedBy;
}

export interface AdminFeedbackCampaignPreview {
  campaign_id: string;
  matched_count: number;
  unmatched_tg_ids: string[];
  unmatched_emails: string[];
  sample: AdminFeedbackCampaignPreviewSample[];
  fingerprint: string;
  max_cost_credits: number;
}

export interface AdminFeedbackDeliveryRow {
  user_id: string;
  tg_id: string | null;
  email: string | null;
  matched_by: FeedbackMatchedBy;
  status: FeedbackDeliveryStatus;
  shown_surface: ClientSurface | null;
  shown_at: string | null;
  answer_text: string | null;
  submitted_at: string | null;
  credits: number;
}

export interface AdminFeedbackDeliveriesData {
  items: AdminFeedbackDeliveryRow[];
  next_cursor: string | null;
}

export interface AdminFeedbackCampaignListData {
  items: AdminFeedbackCampaign[];
}

export interface AdminFeedbackCampaignPublishData {
  campaign_id: string;
  matched_count: number;
  fingerprint: string;
  published_at: string;
}

export interface AdminFeedbackCampaignEndData {
  campaign_id: string;
  status: 'ended';
  ended_at: string;
}

const TG_ID_RE = /^[1-9]\d{0,15}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * 解析运营粘贴的混合目标用户列表（支持换行、中英文逗号、分号与空格分隔），
 * 自动区分 Telegram 数字 ID 与邮箱并去重，供 Admin 页面与 CLI 共用。
 */
export function parseFeedbackTargetsText(raw: string): {
  tgIds: string[];
  emails: string[];
  invalid: string[];
} {
  const tgSet = new Set<string>();
  const emailSet = new Set<string>();
  const invalid: string[] = [];
  const tokens = raw
    .split(/[\r\n,，;；\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  for (const token of tokens) {
    if (TG_ID_RE.test(token)) {
      tgSet.add(token);
    } else if (token.includes('@') && token.length <= 254 && EMAIL_RE.test(token)) {
      emailSet.add(token.toLowerCase());
    } else {
      invalid.push(token);
    }
  }
  return { tgIds: [...tgSet], emails: [...emailSet], invalid };
}
