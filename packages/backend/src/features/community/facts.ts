import { Prisma } from '@prisma/client';
import { queryRestShapedRows } from '../../lib/db.js';
import { getDomainDb } from '../../lib/supabase.js';
import type { CommunityFreeChatFact } from '../free-zone/access.js';
import { isActiveCommunityMember } from './telegram-client.js';

/** 生成链路也会读它（选着免费模型时），和读注册时间同一个上限 */
const FREE_CHAT_READ_TIMEOUT_MS = 5_000;

export interface CommunityClaimFacts {
  /** 已领过入群奖励的时间；null = 未领 */
  grantedAt: string | null;
  /** 领到的免费畅聊；没领或领的是 12-02 前的星尘奖励为 null */
  freeChat: CommunityFreeChatFact | null;
  /** 活动开始时已在群里的成员（走手动验证，不走 webhook 发奖） */
  excluded: boolean;
}

/** 社群入口与增长弹窗共用的领奖事实，保证两处口径一致。 */
export async function readCommunityClaimFacts(
  userId: string,
  telegramUserId: string,
  chatId: string
): Promise<CommunityClaimFacts> {
  const db = getDomainDb('features');
  const [claim, exclusion] = await Promise.all([
    db
      .from('community_reward_claims')
      .select('granted_at, free_chat_starts_at, free_chat_ends_at')
      .eq('user_id', userId)
      .eq('community_chat_id', chatId)
      .maybeSingle(),
    db
      .from('community_reward_exclusions')
      .select('telegram_user_id')
      .eq('community_chat_id', chatId)
      .eq('telegram_user_id', telegramUserId)
      .maybeSingle(),
  ]);
  if (claim.error) throw claim.error;
  if (exclusion.error) throw exclusion.error;
  const row = claim.data as ClaimRow | null;
  return {
    grantedAt: row?.granted_at ?? null,
    freeChat: toFreeChat(row),
    excluded: Boolean(exclusion.data),
  };
}

interface ClaimRow {
  granted_at: string;
  free_chat_starts_at: string | null;
  free_chat_ends_at: string | null;
}

function toFreeChat(row: ClaimRow | null): CommunityFreeChatFact | null {
  if (!row?.free_chat_starts_at || !row.free_chat_ends_at) return null;
  return {
    grantedAt: row.granted_at,
    startsAt: row.free_chat_starts_at,
    endsAt: row.free_chat_ends_at,
  };
}

/**
 * 畅聊开放判定用：这个用户领到的进群畅聊（不看是哪个群，只有一个官方群）。
 * 走 (user_id, community_chat_id) 唯一索引前缀；旧的星尘奖励起止为空，过滤掉。
 */
export async function readCommunityFreeChat(userId: string): Promise<CommunityFreeChatFact | null> {
  const rows = await queryRestShapedRows<ClaimRow>(
    Prisma.sql`
      select granted_at, free_chat_starts_at, free_chat_ends_at
      from features.community_reward_claims
      where user_id = ${userId}::uuid
        and free_chat_ends_at is not null
      order by granted_at desc
      limit 1
    `,
    AbortSignal.timeout(FREE_CHAT_READ_TIMEOUT_MS)
  ).catch((error: unknown) => {
    throw new Error(`查询进群畅聊失败：${(error as Error).message}`, { cause: error });
  });
  return toFreeChat(rows[0] ?? null);
}

/**
 * 按 bot 收到的最近一次成员变化判断此人现在是否在群里。
 * 收据只覆盖活动开始后的变化；更早就在群里的人已在排除名单里，不依赖这里。
 */
export async function isInCommunityByReceipts(
  telegramUserId: string,
  chatId: string
): Promise<boolean> {
  const { data, error } = await getDomainDb('features')
    .from('community_update_receipts')
    .select('new_status')
    .eq('community_chat_id', chatId)
    .eq('telegram_user_id', telegramUserId)
    .order('occurred_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const status = (data as { new_status: string } | null)?.new_status;
  return status === 'restricted' || (status !== undefined && isActiveCommunityMember(status));
}

/** 这次之前是否已有过一次有效入群（用于「没账号的人只欢迎一次」）。 */
export async function hasEarlierEligibleJoin(
  telegramUserId: string,
  chatId: string,
  updateId: number
): Promise<boolean> {
  const { data, error } = await getDomainDb('features')
    .from('community_update_receipts')
    .select('update_id')
    .eq('community_chat_id', chatId)
    .eq('telegram_user_id', telegramUserId)
    .eq('eligible', true)
    .neq('update_id', updateId)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}
