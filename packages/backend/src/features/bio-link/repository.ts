/**
 * 简介挂链接的读写：邀请码（不记进过邀请中心）、每日奖励（billing.grant_bio_link_reward）、
 * 最近一次领奖日期、拉新战绩。读写失败一律抛出，由调用方决定 500 还是降级。
 */
import { getDomainDb } from '../../lib/supabase.js';

const TIMEOUT_MS = 5_000;

export interface InviteRewardTotals {
  invitedCount: number;
  freeChatHours: number;
  /** since 之后到账的畅聊奖励 */
  newCount: number;
  newFreeChatHours: number;
}

export async function ensureOwnInviteCode(userId: string): Promise<string> {
  const { data, error } = await getDomainDb('traffic')
    .rpc('ensure_invite_code', { p_user_id: userId, p_mark_center_entered: false })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw new Error(`ensure_invite_code 失败：${error.message}`, { cause: error });
  const code = (data as Array<{ code: string }> | null)?.[0]?.code;
  if (!code) throw new Error('ensure_invite_code 没有返回邀请码');
  return code;
}

/** 最近一次领到简介奖励的北京日期（YYYY-MM-DD）；从没领过为 null。 */
export async function readLatestRewardDate(userId: string): Promise<string | null> {
  const { data, error } = await getDomainDb('billing')
    .from('bio_link_rewards')
    .select('reward_date')
    .eq('user_id', userId)
    .order('reward_date', { ascending: false })
    .limit(1)
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS))
    .maybeSingle();
  if (error) throw new Error(`读简介奖励记录失败：${error.message}`, { cause: error });
  return (data as { reward_date: string } | null)?.reward_date ?? null;
}

/** 当天首次才入账；同一天重复调用返回 0。 */
export async function grantDailyReward(
  userId: string,
  rewardDate: string,
  credits: number
): Promise<number> {
  const { data, error } = await getDomainDb('billing')
    .rpc('grant_bio_link_reward', {
      p_user_id: userId,
      p_reward_date: rewardDate,
      p_credits: credits,
    })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw new Error(`grant_bio_link_reward 失败：${error.message}`, { cause: error });
  const row = (data as Array<{ status: string; credits: number }> | null)?.[0];
  return row?.status === 'granted' ? Number(row.credits) : 0;
}

export async function readInviteRewardTotals(
  userId: string,
  since: string | null
): Promise<InviteRewardTotals> {
  const traffic = getDomainDb('traffic');
  const [relations, rewards] = await Promise.all([
    traffic
      .from('invite_relations')
      .select('id', { count: 'exact', head: true })
      .eq('inviter_user_id', userId)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS)),
    traffic
      .from('invite_reward_logs')
      .select('free_chat_hours, granted_at')
      .eq('inviter_user_id', userId)
      .not('free_chat_hours', 'is', null)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS)),
  ]);
  const error = relations.error ?? rewards.error;
  if (error) throw new Error(`读拉新战绩失败：${error.message}`, { cause: error });
  const rows = (rewards.data ?? []) as Array<{ free_chat_hours: number; granted_at: string }>;
  const sinceMs = since ? Date.parse(since) : Number.NaN;
  const fresh = Number.isFinite(sinceMs)
    ? rows.filter((row) => Date.parse(row.granted_at) > sinceMs)
    : [];
  const hours = (list: typeof rows) => list.reduce((sum, row) => sum + row.free_chat_hours, 0);
  return {
    invitedCount: relations.count ?? 0,
    freeChatHours: hours(rows),
    newCount: fresh.length,
    newFreeChatHours: hours(fresh),
  };
}
