import { z } from 'zod';

/**
 * 2026 年终回顾。只传计数和日期：角色名、卡名、对话内容一律不进这个契约。
 * 设计见 .trellis/tasks/12-23-year-review/design.md。
 */

export const YEAR_REVIEW_CONFIG_KEY = 'year_review_config';

const Instant = z.string().datetime({ offset: true });

/** 运营托管配置；缺失、不合法或 enabled=false 时整个功能关闭。 */
export const YearReviewConfigSchema = z
  .object({
    enabled: z.boolean(),
    /** 素材清单地址（文件名带内容哈希，换素材就换地址） */
    manifest_url: z.string().url().max(500),
    /** 个人数字统计到这一刻为止；改了会自动重算 */
    stats_cutoff_at: Instant,
    /** 从这一刻起，合资格用户在后台悄悄下载素材 */
    preload_at: Instant,
    /** 开放：自动浮现一次，「我的」页出现入口 */
    open_at: Instant,
    /** 关闭全部入口 */
    close_at: Instant,
    /** 提前验收用：这些账号不看时间，直接按开放处理 */
    preview_user_ids: z.array(z.string().uuid()).max(20),
  })
  .strict()
  .refine((value) => Date.parse(value.preload_at) <= Date.parse(value.open_at), {
    message: '下载时间不能晚于开放时间',
    path: ['preload_at'],
  })
  .refine((value) => Date.parse(value.stats_cutoff_at) <= Date.parse(value.open_at), {
    message: '数据截止不能晚于开放时间',
    path: ['stats_cutoff_at'],
  })
  .refine((value) => Date.parse(value.open_at) < Date.parse(value.close_at), {
    message: '关闭时间必须晚于开放时间',
    path: ['close_at'],
  });
export type YearReviewConfig = z.infer<typeof YearReviewConfigSchema>;

export const DEFAULT_YEAR_REVIEW_CONFIG: YearReviewConfig = {
  enabled: false,
  manifest_url: 'https://example.com/manifest.json',
  stats_cutoff_at: '2026-12-30T00:00:00+08:00',
  preload_at: '2026-12-28T20:00:00+08:00',
  open_at: '2026-12-30T20:00:00+08:00',
  close_at: '2027-01-16T00:00:00+08:00',
  preview_user_ids: [],
};

export interface YearReviewStats {
  /** 第几位注册 */
  joined_rank: number;
  /** 第一次聊天的北京日期 YYYY-MM-DD */
  first_chat_date: string;
  /** 换算好的书名，例如「一部《百年孤独》」；不传具体字数 */
  book: string;
  /** 聊过几位角色 */
  character_count: number;
  /** 和聊得最多的那位聊了几轮 */
  favorite_rounds: number;
  /** 记忆条数，可能为 0 */
  memory_count: number;
}

/** 挂在进场摘要里；没有资格、没开放、已关闭时整个字段不出现。 */
export interface YearReviewEntry {
  manifest_url: string;
  /** 开放前只下载素材，stats 为 null */
  stats: YearReviewStats | null;
  /** 已开放且这个账号还没看过：到齐后自动浮现一次 */
  auto_show: boolean;
}

// ==== POST /api/year-review/event ====

export const YearReviewEventRequestSchema = z
  .object({ action: z.enum(['shown', 'entered', 'finished']) })
  .strict();
export type YearReviewEventAction = z.infer<typeof YearReviewEventRequestSchema>['action'];
export interface YearReviewEventData {
  recorded: true;
}
