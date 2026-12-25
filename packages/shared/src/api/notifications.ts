import { z } from 'zod';

import type { FeedbackCampaignPrompt } from './feedback-campaigns.js';
import { VIP_EXPIRY_NOTIFICATION_KIND } from './vip.js';

export type NotificationScope = 'official' | 'personal';
export type NotificationCategory = 'announcement' | 'activity' | 'system' | 'interaction';

export const NotificationKindSchema = z.enum([
  VIP_EXPIRY_NOTIFICATION_KIND,
  'character_wish_response',
  'character_wish_bounty',
]);
export type NotificationKind = z.infer<typeof NotificationKindSchema>;

/** 读历史通知用：2026-12-18 前写入的还有「到期前 3 天」expiring_soon；新写入只有 VipReminderWindowSchema 两种 */
export const VipReminderMetadataWindowSchema = z.enum([
  'expiring_soon',
  'renewal_open',
  'expires_today',
]);
export type VipReminderMetadataWindow = z.infer<typeof VipReminderMetadataWindowSchema>;

export const VipExpiryNotificationMetadataSchema = z.object({
  reminder_window: VipReminderMetadataWindowSchema,
  observed_valid_until: z.string().min(1),
});
export type VipExpiryNotificationMetadata = z.infer<typeof VipExpiryNotificationMetadataSchema>;

export const CharacterWishNotificationMetadataSchema = z.object({
  wish_id: z.string().uuid(),
  character_id: z.string().uuid(),
});
export type CharacterWishNotificationMetadata = z.infer<
  typeof CharacterWishNotificationMetadataSchema
>;

export const CharacterWishBountyNotificationMetadataSchema = z.object({
  wish_id: z.string().uuid(),
  event: z.enum(['allocate_due', 'refunded', 'auto_settled', 'awarded', 'not_awarded']),
});
export type CharacterWishBountyNotificationMetadata = z.infer<
  typeof CharacterWishBountyNotificationMetadataSchema
>;

export const VIP_EXPIRY_REMINDER_ACTION_PATH = '/vip' as const;

export interface NotificationItem {
  id: string;
  scope: NotificationScope;
  category: NotificationCategory;
  title: string;
  body: string;
  published_at: string;
  created_at: string;
  is_read: boolean;
  kind?: NotificationKind | null;
  action_path?: string | null;
  metadata?:
    | VipExpiryNotificationMetadata
    | CharacterWishNotificationMetadata
    | CharacterWishBountyNotificationMetadata
    | null;
}

export interface GetNotificationsData {
  notifications: NotificationItem[];
  next_cursor: string | null;
}

export interface NotificationUnreadCountData {
  official: number;
  personal: number;
  total: number;
}

/**
 * 发布超过 14 天的消息一律视为已读：不计未读数、列表 is_read 为 true，前端收进「更早」。
 * 前后端共用这一条判断，红点和列表才不会对不上。
 */
export const NOTIFICATION_UNREAD_WINDOW_MS = 14 * 86_400_000;

export function isOutsideNotificationUnreadWindow(publishedAt: string, nowMs: number): boolean {
  const published = Date.parse(publishedAt);
  return Number.isFinite(published) && published < nowMs - NOTIFICATION_UNREAD_WINDOW_MS;
}

/**
 * 两种写法：
 * - `ids`：只把这些 id 标已读；同时带 scope 时再限制到该分类。只传 scope 不会全部已读。
 * - `scope` + `all: true`（不能带 ids）：把该分类 14 天窗口内的未读全部标已读。
 */
export interface MarkNotificationsReadRequest {
  scope?: NotificationScope;
  ids?: string[];
  all?: true;
}

export interface MarkNotificationsReadData {
  marked: number;
}

/**
 * 详情只返回发送时的通知事实。当前会员状态走 GET /api/vip/status，
 * 续费后的实时状态不能回写这条历史正文。
 */
export interface GetNotificationDetailData {
  notification: NotificationItem;
}

/** 回访弹窗直接展示的未读消息上限（前 3 条直接呈现，其余收进折叠往期区）。 */
export const ENTRY_NOTIFICATION_UNREAD_LIMIT = 3;

/** 回访弹窗折叠「往期公告与通知」区最多展示的条数。 */
export const ENTRY_NOTIFICATION_HISTORY_LIMIT = 8;

/**
 * 兜底老用户判定：若本地无访问记录（换设备 / 清缓存 / 首次升级到本版本），
 * 账号创建时间早于该时长即视为已注册老用户；新用户首访期间不会被误弹。
 */
export const RETURNING_USER_MIN_ACCOUNT_AGE_MS = 10 * 60_000;

export interface EntryNotificationDigestData {
  account_created_at: string;
  /** 合并官方与个人两类后的最新未读（最多前 3 条，按发布时间倒序）。 */
  unread: NotificationItem[];
  /** 折叠展示的其余往期公告与通知（包含第 4 条及之后的未读与近期已读，按发布时间倒序）。 */
  history: NotificationItem[];
  /** 14 天窗口内的总未读条数（官方 + 个人）。 */
  total_unread: number;
  /** 适用于当前端的待弹一次性反馈问卷（最多 5 份；未传 surface 或降级时省略/为空）。 */
  feedback_campaigns?: FeedbackCampaignPrompt[];
}
