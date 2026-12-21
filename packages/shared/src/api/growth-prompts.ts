import { z } from 'zod';

import type { VipRenewalOffer } from './vip-renewal.js';

/**
 * 增长弹窗：到点后在平静时刻弹出的进群 / VIP 邀请。
 * 服务端只返回当下「前置条件与展示上限都满足」的弹窗；轮数门槛由前端用
 * total_rounds + 本次打开新完成的轮数判断，避免每完成一轮都请求一次。
 * VIP 弹窗的时机跟着畅聊走（见 VipPromptContext），at_rounds 由服务端按场景给出。
 */
export const GROWTH_PROMPT_KINDS = ['community', 'vip', 'bio_link', 'vip_renewal'] as const;
export type GrowthPromptKind = (typeof GROWTH_PROMPT_KINDS)[number];

export const GROWTH_PROMPT_EVENTS = ['shown', 'accepted', 'dismissed'] as const;
export type GrowthPromptEvent = (typeof GROWTH_PROMPT_EVENTS)[number];

/**
 * 进群弹窗场景：
 * - rounds：累计轮数到点（最多 2 次、间隔 24 小时）；
 * - trial_ended：新人体验刚结束，完成被切到付费的那一轮后弹，每次结束一次，不占 rounds 的次数。
 */
export const COMMUNITY_PROMPT_CONTEXTS = ['rounds', 'trial_ended'] as const;
export type CommunityPromptContext = (typeof COMMUNITY_PROMPT_CONTEXTS)[number];

export interface CommunityGrowthPrompt {
  kind: 'community';
  at_rounds: number;
  /** 进群送几天免费畅聊（接在当前畅聊之后） */
  reward_days: number;
  context: CommunityPromptContext;
  telegram_url: string;
  /** openTelegramLink 不可用时让用户手动搜索的账号 */
  fallback_handle: string;
}

/**
 * VIP 弹窗场景（畅聊按身份开放之后）：
 * - trial_ended：新人试用刚结束，完成被切到付费的那一轮后弹；
 * - welfare_ended：畅聊福利期刚结束，同上，只弹一次；
 * - community_ended：进群送的畅聊刚结束，同上，只弹一次；
 * - vip_day：会员畅聊日开放中，非会员打开小程序时弹。
 */
export const VIP_PROMPT_CONTEXTS = [
  'trial_ended',
  'welfare_ended',
  'community_ended',
  'vip_day',
] as const;
export type VipPromptContext = (typeof VIP_PROMPT_CONTEXTS)[number];

export interface VipGrowthPrompt {
  kind: 'vip';
  at_rounds: number;
  price_cents: number;
  duration_days: number;
  /** 开通立得的星尘（配置两项合计） */
  bonus_credits: number;
  /** 会员每日签到可领的星尘 */
  checkin_daily_credits: number;
  /** 以下字段旧后端（累计 50 轮弹窗）不返回 */
  context?: VipPromptContext;
  /** bonus_credits 里配置在 main 一项的部分（2026-12-09 起两项进同一个钱包） */
  bonus_main_credits?: number;
  /** 开通/续费立享几天畅聊 */
  welcome_days?: number;
  /** 会员每周畅聊日（北京时间） */
  vip_day?: { weekday: number; start_minute: number; duration_minutes: number };
  /** 命中新人首充实验且畅聊试用刚结束时，附带低门槛首充跳转入口 */
  first_recharge_cta?: { price_cents: number; total_credits: number };
}

/**
 * TG 简介挂链接（2026-12-10）：只给注册满 N 天、近两天没挂着的 TG 用户，本次打开聊完一轮后弹。
 * bio_text 随弹窗下发：一键复制必须在点击同步栈里写剪贴板，不能等网络。
 */
export interface BioLinkGrowthPrompt {
  kind: 'bio_link';
  at_rounds: number;
  monthly_credits: number;
  /** 每天产出星尘（v2 新增，旧后端不返回时前端按默认展示） */
  daily_credits?: number;
  invite_free_chat_days: number;
  bio_text: string;
}

/**
 * VIP 临期续费（2026-12-18）：有效会员离到期不超过 7 天时，只在窗口里的会员畅聊日和最后 48 小时弹，
 * 每个北京日期最多一次。打开就弹（at_rounds = 0）。
 */
export interface VipRenewalGrowthPrompt {
  kind: 'vip_renewal';
  at_rounds: number;
  offer: VipRenewalOffer;
}

export type GrowthPrompt =
  | CommunityGrowthPrompt
  | VipGrowthPrompt
  | BioLinkGrowthPrompt
  | VipRenewalGrowthPrompt;

/**
 * 后台回复一次性引导（2026-12-01）：累计 at_rounds 轮之后，第一次等回复超过 wait_ms 还没出结果时，
 * 替用户走一遍「退出对话 → 小说 → 开始阅读」，教他回复会在后台接着写、变绿点回来。只教一次。
 */
export interface ReplyTourPrompt {
  at_rounds: number;
  wait_ms: number;
}

// ==== GET /api/growth/prompts ====
export interface GetGrowthPromptsData {
  /** 服务端累计成功轮数（不分角色） */
  total_rounds: number;
  /** 按优先级排序：VIP 临期续费、进群、VIP、简介挂链接 */
  prompts: GrowthPrompt[];
  /** 还没教过时给出时机；null = 教过了。旧后端不返回 */
  reply_tour?: ReplyTourPrompt | null;
}

// ==== POST /api/growth/prompts/events ====
export const RecordGrowthPromptEventRequestSchema = z
  .object({
    kind: z.enum(GROWTH_PROMPT_KINDS),
    event: z.enum(GROWTH_PROMPT_EVENTS),
  })
  .strict();
export type RecordGrowthPromptEventRequest = z.infer<typeof RecordGrowthPromptEventRequestSchema>;

export interface RecordGrowthPromptEventData {
  /** shown 超出上限或间隔时为 false，前端不应再弹 */
  recorded: boolean;
}

// ==== POST /api/growth/reply-tour/events ====
/**
 * shown：引导出现（记"教过"）；accepted：选了出去逛逛；declined：选了继续等；
 * skipped：中途跳过；aborted：页面元素等不到或路径意外变化，引导自己结束；completed：点绿点回到对话。
 */
export const REPLY_TOUR_EVENTS = [
  'shown',
  'accepted',
  'declined',
  'skipped',
  'aborted',
  'completed',
] as const;
export type ReplyTourEvent = (typeof REPLY_TOUR_EVENTS)[number];

export const REPLY_TOUR_STEPS = [
  'propose',
  'pill',
  'novels',
  'book',
  'read',
  'handoff',
  'green',
] as const;
export type ReplyTourStep = (typeof REPLY_TOUR_STEPS)[number];

export const RecordReplyTourEventRequestSchema = z
  .object({
    event: z.enum(REPLY_TOUR_EVENTS),
    step: z.enum(REPLY_TOUR_STEPS).optional(),
  })
  .strict();
export type RecordReplyTourEventRequest = z.infer<typeof RecordReplyTourEventRequestSchema>;

export interface RecordReplyTourEventData {
  /** 只有 shown 会写标记；其他事件只记日志，恒为 false */
  recorded: boolean;
}
