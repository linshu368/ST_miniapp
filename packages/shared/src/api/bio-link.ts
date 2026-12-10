import { z } from 'zod';

/**
 * TG 简介挂链接领奖（2026-12-10）。
 * 用户把「一句话 + 本人邀请链接」挂进 Telegram 简介；服务端用 bot getChat 读简介，
 * 只认带本人邀请码的我方链接（不认文字），每天第一次检测到挂着发一次星尘。
 * 新人经链接进入后的拉新奖励走邀请规则（见 invite.ts），简介链接与邀请链接同一套。
 */

export const BIO_LINK_CONFIG_KEY = 'bio_link_config';

/** 运营托管配置 bio_link_config；缺失或不合法时功能关闭。 */
export const BioLinkConfigSchema = z
  .object({
    enabled: z.boolean(),
    /** 每天检测到挂着发的星尘 */
    daily_credits: z.number().int().min(1).max(1000),
    /** 话术里的「每月白给 N 星尘」 */
    monthly_credits: z.number().int().min(1).max(100000),
    /** 链接前面那句话（用户可以改，检测不看它） */
    intro_text: z.string().trim().min(1).max(60),
    prompt: z
      .object({
        enabled: z.boolean(),
        /** 只弹注册满 N 天的老用户 */
        min_account_age_days: z.number().int().min(0).max(365),
        max_shows: z.number().int().min(1).max(10),
        min_interval_hours: z
          .number()
          .int()
          .min(1)
          .max(24 * 30),
      })
      .strict(),
    /** 截图教程（按系统），每项一张图片 URL；空数组只显示文字步骤 */
    tutorial: z
      .object({
        ios: z.array(z.string().url().max(500)).max(6),
        android: z.array(z.string().url().max(500)).max(6),
      })
      .strict(),
  })
  .strict();
export type BioLinkConfig = z.infer<typeof BioLinkConfigSchema>;

/**
 * linked：今天已检测到挂着（已发过今天的奖励）；
 * missing：简介里没有本人链接，以前也没挂过；
 * removed：以前挂过（领过奖），现在简介里没有了；
 * unreadable：bot 读不到这个人的简介（没跟 bot 说过话且隐私限制等），需要先点一下 bot；
 * unknown：这次没检测成（Telegram 超时/故障），稍后再试。
 */
export const BIO_LINK_STATES = ['linked', 'missing', 'removed', 'unreadable', 'unknown'] as const;
export type BioLinkState = (typeof BIO_LINK_STATES)[number];

// ==== POST /api/bio-link/check ====
export const BioLinkCheckRequestSchema = z
  .object({
    /** 用户刚挂完回来 / 手动点检测：跳过服务端短期缓存 */
    force: z.boolean().optional(),
    /** 返回这之后到账的拉新奖励（前端存上次看过的时间） */
    since: z.string().datetime({ offset: true }).optional(),
  })
  .strict();
export type BioLinkCheckRequest = z.infer<typeof BioLinkCheckRequestSchema>;

export interface BioLinkInviteSummary {
  /** 通过本人链接（简介或邀请）绑定的新人数 */
  invited_count: number;
  /** 拉新累计获得的免费畅聊天数（小时 / 24，可为小数时向下取整） */
  free_chat_days: number;
}

export interface BioLinkStatusData {
  /** false 时其余字段无意义，前端隐藏全部入口 */
  enabled: boolean;
  state: BioLinkState;
  /** 一键复制的内容：话术 + 空格 + 链接 */
  bio_text: string;
  /** t.me/<bot>?startapp=inv_<code>（不带 https://） */
  link: string;
  /** 读不到简介时引导打开的 bot */
  bot_username: string;
  daily_credits: number;
  monthly_credits: number;
  /** 每个新人（聊够门槛）送邀请人的畅聊天数，弹窗与小字用 */
  invite_free_chat_days: number;
  /** 本次调用发出的星尘；0 = 没发 */
  granted_credits: number;
  invite: BioLinkInviteSummary;
  /** since 之后到账的拉新奖励；没传 since 时为 0 */
  new_invite_rewards: { count: number; free_chat_days: number };
  tutorial: { ios: string[]; android: string[] };
}
