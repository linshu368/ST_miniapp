// 用户一次性/水位类 UI 标记（看过、做过、弹过几次）。存储见 migration 20261117_db_reorg_p3b1_user_marks.sql。
// 表只读；写只经数据库函数，计数与水位在一条 upsert 里完成，多端同时触发不会丢次数。

import { Prisma } from '@prisma/client';
import { queryRestShapedRows } from '../../lib/db.js';
import { getDomainDb } from '../../lib/supabase.js';

/** mark_key = <功能>.<事件>；新标记不改表，在这里登记即可。 */
export const USER_MARK_KEYS = {
  vipEntrySeen: 'vip_entry.seen',
  charactersLatestSeen: 'characters_latest.seen',
  growthPromptCommunity: 'growth_prompt.community',
  growthPromptVip: 'growth_prompt.vip',
  growthPromptBioLink: 'growth_prompt.bio_link',
  growthPromptVipRenewal: 'growth_prompt.vip_renewal',
  /** 后台回复一次性引导出现过（count>0 即教过） */
  replyTourShown: 'reply_tour.shown',
  /** 确认过年满 18 岁并同意协议；版本号见 shared AGE_GATE_VERSION，换版本换 key。 */
  ageGateConfirmedV1: 'age_gate.confirmed_v1',
  /** 点了聊天页的续章分享图标（点满 CONTINUATION_BADGE_TAP_LIMIT 次后不再显示「15%」角标） */
  continuationShareBadgeTap: 'continuation_share.badge_tap',
  /** 画图入口引导期间写完的回复数（到 CHAT_IMAGE_INTRO_MAX_REPLIES 条后引导退场） */
  chatImageIntroSeen: 'chat_image_intro.seen',
  /** 关掉了画图邀请卡（count>0 即不再引导） */
  chatImageIntroDismissed: 'chat_image_intro.dismissed',
  /** 阶段 3 首卡退出轻换卡接力已触发过（每人终身最多 1 次） */
  exitCardRelayTriggered: 'exit_card_relay.triggered',
} as const;

export type UserMarkKey = (typeof USER_MARK_KEYS)[keyof typeof USER_MARK_KEYS];

export interface UserMark {
  mark_key: string;
  count: number;
  /** 第一次发生的时间，写入后不变。 */
  first_at: string | null;
  /** 最近一次发生的时间（水位）。 */
  last_at: string | null;
  last_action: string | null;
  last_action_at: string | null;
}

const MARK_COLUMNS = 'mark_key, count, first_at, last_at, last_action, last_action_at';
const MARK_TIMEOUT_MS = 5_000;

export class UserMarksRepository {
  private get features() {
    return getDomainDb('features');
  }

  /** VIP 状态每轮对话都会带出这次读取：走直连，不受 Cloudflare 链路劣化影响（见 lib/db.ts）。 */
  async read(userId: string, keys: readonly UserMarkKey[]): Promise<Map<string, UserMark>> {
    if (keys.length === 0) return new Map();
    const rows = await queryRestShapedRows<UserMark>(
      Prisma.sql`select ${Prisma.raw(MARK_COLUMNS)} from features.user_marks
        where user_id = ${userId}::uuid and mark_key in (${Prisma.join(keys)})`,
      AbortSignal.timeout(MARK_TIMEOUT_MS)
    ).catch((error: unknown) => {
      throw new Error(`查询用户标记失败：${(error as Error).message}`, { cause: error });
    });
    return new Map(rows.map((row) => [row.mark_key, { ...row, count: Number(row.count) }]));
  }

  async readOne(userId: string, key: UserMarkKey): Promise<UserMark | null> {
    return (await this.read(userId, [key])).get(key) ?? null;
  }

  /** 记一次：count+1，first_at 只写一次，last_at 取最新。at 缺省为数据库时间。 */
  async touch(userId: string, key: UserMarkKey, at?: string): Promise<void> {
    const { error } = await this.features
      .rpc('touch_user_mark', { p_user_id: userId, p_mark_key: key, p_at: at ?? null })
      .abortSignal(AbortSignal.timeout(MARK_TIMEOUT_MS));
    if (error) throw new Error(`记录用户标记失败：${error.message}`, { cause: error });
  }
}
