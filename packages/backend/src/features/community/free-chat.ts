/**
 * 官方社群入群奖励：发免费畅聊（2026-12-02 起取代 500 星尘）。
 *
 * 顺延叠加：先按畅聊开放判定算出「此刻起畅聊能连续开放到哪」（新人体验、会员开通礼、会员畅聊日、福利期），
 * 交给数据库函数取 max(它, now()) + 天数落库。读用户事实失败就整体失败（收据记 failed、人工补发），
 * 不能退化成「从现在算」——那会吞掉新人体验。
 */
import type { VerifyCommunityMembershipStatus } from '@miniapp/shared';
import { getDomainDb } from '../../lib/supabase.js';
import { findUserCreatedAt } from '../../lib/user.js';
import { MiniappVipRepository } from '../../infrastructure/repositories/MiniappVipRepository.js';
import { freeZoneCoveredUntil } from '../free-zone/access.js';
import { fetchFreeZoneConfig } from '../free-zone/config.js';
import { readManualFreeChat } from '../free-zone/manual-grants.js';
import { resolveTrialHoursOverride } from '../free-zone/trial-hours-experiment.js';

export interface CommunityFreeChatGrant {
  status: Extract<
    VerifyCommunityMembershipStatus,
    'rewarded' | 'already_rewarded' | 'ineligible' | 'disabled'
  >;
  days: number;
  grantedAt: string | null;
  endsAt: string | null;
  /** 这次是接在已有畅聊之后（而不是从现在起） */
  extended: boolean;
}

type GrantRow = {
  status: CommunityFreeChatGrant['status'];
  starts_at: string | null;
  ends_at: string | null;
  granted_at: string | null;
};

let vipRepository: MiniappVipRepository | null = null;
const vip = () => (vipRepository ??= new MiniappVipRepository());

/** 送几天：运营平台畅聊配置 access.community_days */
export async function readCommunityFreeChatDays(): Promise<number> {
  return (await fetchFreeZoneConfig()).access.community_days;
}

/** updateId 为 null 表示活动前老成员手动验证；有值是 webhook 新入群的收据号。 */
export async function grantCommunityFreeChat(input: {
  userId: string;
  telegramUserId: string;
  chatId: string;
  updateId: number | null;
  now?: () => Date;
}): Promise<CommunityFreeChatGrant> {
  const now = (input.now ?? (() => new Date()))();
  const [config, createdAt, vipValidUntil, lastVipGrant, manualFreeChat] = await Promise.all([
    fetchFreeZoneConfig(),
    findUserCreatedAt(input.userId),
    vip().readValidUntil(input.userId),
    vip().readLatestGrant(input.userId),
    readManualFreeChat(input.userId, now.getTime()),
  ]);
  const trialHoursOverride = await resolveTrialHoursOverride(input.userId, createdAt, {
    nowMs: now.getTime(),
  });
  const days = config.access.community_days;
  const extendFrom = freeZoneCoveredUntil({
    config,
    now,
    // 还没领过才会真的发；领过的数据库函数直接返回 already_rewarded，不用读进群畅聊。
    facts: {
      createdAt,
      vipValidUntil,
      lastVipGrantAt: lastVipGrant?.grantedAt ?? null,
      lastVipGrantRenewal: lastVipGrant?.renewal ?? null,
      communityFreeChat: null,
      manualFreeChat,
      trialHoursOverride,
    },
  });
  const { data, error } = await getDomainDb('features').rpc('grant_community_join_free_chat', {
    p_user_id: input.userId,
    p_telegram_user_id: input.telegramUserId,
    p_community_chat_id: input.chatId,
    p_free_chat_days: days,
    p_extend_from: extendFrom === null ? null : new Date(extendFrom).toISOString(),
    p_telegram_update_id: input.updateId,
  });
  if (error) throw error;
  const row = (data as GrantRow[] | null)?.[0];
  if (!row) throw new Error('community free chat RPC returned no row');
  return {
    status: row.status,
    days,
    grantedAt: row.granted_at,
    endsAt: row.ends_at,
    extended:
      row.status === 'rewarded' && row.starts_at !== null && row.granted_at !== null
        ? Date.parse(row.starts_at) > Date.parse(row.granted_at)
        : false,
  };
}
