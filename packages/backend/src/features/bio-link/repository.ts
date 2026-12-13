/**
 * 简介挂链接的读写：邀请码（不记进过邀请中心）、星尘池进池/领取/汇总、
 * 挂链状态表（features.bio_link_states）、每日巡检候选与拉新战绩。
 * 读写失败一律抛出，由调用方决定 500 还是降级。
 */
import { getDomainDb } from '../../lib/supabase.js';

const TIMEOUT_MS = 5_000;

export type PersistedBioLinkStatus = 'linked' | 'removed' | 'unreadable';

export interface InviteRewardTotals {
  invitedCount: number;
  freeChatHours: number;
  /** since 之后到账的畅聊奖励 */
  newCount: number;
  newFreeChatHours: number;
}

export interface BioLinkVaultSummary {
  pendingCredits: number;
  latestRewardDate: string | null;
  accruedToday: boolean;
  claimedToday: boolean;
  everRewarded: boolean;
}

export interface BioLinkAccrualResult {
  status: 'accrued' | 'already_accrued' | 'claimed_today' | 'capped';
  addedCredits: number;
  pendingCredits: number;
}

export interface BioLinkClaimResult {
  status: 'claimed' | 'empty';
  claimedCredits: number;
  claimedDays: number;
  ledgerId: string | null;
}

export interface BioLinkStateRow {
  status: PersistedBioLinkStatus;
  lastCheckedDate: string;
}

export interface BioLinkScanCandidate {
  userId: string;
  tgId: string;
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

/** 最近一次产出简介奖励的北京日期（YYYY-MM-DD）；从没产过为 null。 */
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

/** 汇总用户的简介星尘池余额、最近产出日与今日产出/领取状态。 */
export async function readVaultSummary(
  userId: string,
  today: string
): Promise<BioLinkVaultSummary> {
  const { data, error } = await getDomainDb('billing')
    .rpc('get_bio_link_vault_summary', { p_user_id: userId, p_today: today })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw new Error(`get_bio_link_vault_summary 失败：${error.message}`, { cause: error });
  const row = (
    data as Array<{
      pending_credits: number | string;
      latest_reward_date: string | null;
      accrued_today: boolean;
      claimed_today: boolean;
      ever_rewarded: boolean;
    }> | null
  )?.[0];
  return {
    pendingCredits: row ? Number(row.pending_credits) : 0,
    latestRewardDate: row?.latest_reward_date ?? null,
    accruedToday: row?.accrued_today === true,
    claimedToday: row?.claimed_today === true,
    everRewarded: row?.ever_rewarded === true,
  };
}

/** 当天首次挂链进池（不超过 capCredits，且今天已领空则不重产）。 */
export async function accrueDailyReward(
  userId: string,
  rewardDate: string,
  dailyCredits: number,
  capCredits: number
): Promise<BioLinkAccrualResult> {
  const { data, error } = await getDomainDb('billing')
    .rpc('accrue_bio_link_reward', {
      p_user_id: userId,
      p_reward_date: rewardDate,
      p_daily_credits: dailyCredits,
      p_cap_credits: capCredits,
    })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw new Error(`accrue_bio_link_reward 失败：${error.message}`, { cause: error });
  const row = (
    data as Array<{
      status: BioLinkAccrualResult['status'];
      added_credits: number | string;
      pending_credits: number | string;
    }> | null
  )?.[0];
  if (!row) throw new Error('accrue_bio_link_reward 没有返回结果');
  return {
    status: row.status,
    addedCredits: Number(row.added_credits),
    pendingCredits: Number(row.pending_credits),
  };
}

/** 一次性领取池中全部未领星尘并入通用钱包。 */
export async function claimPendingRewards(userId: string): Promise<BioLinkClaimResult> {
  const { data, error } = await getDomainDb('billing')
    .rpc('claim_bio_link_rewards', { p_user_id: userId })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw new Error(`claim_bio_link_rewards 失败：${error.message}`, { cause: error });
  const row = (
    data as Array<{
      status: BioLinkClaimResult['status'];
      claimed_credits: number | string;
      claimed_days: number;
      ledger_id: string | null;
    }> | null
  )?.[0];
  if (!row) throw new Error('claim_bio_link_rewards 没有返回结果');
  return {
    status: row.status,
    claimedCredits: Number(row.claimed_credits),
    claimedDays: Number(row.claimed_days),
    ledgerId: row.ledger_id ?? null,
  };
}

/** 读已登记用户的最新挂链状态；从未挂过链返回 null。 */
export async function readBioLinkState(userId: string): Promise<BioLinkStateRow | null> {
  const { data, error } = await getDomainDb('features')
    .from('bio_link_states')
    .select('status, last_checked_date')
    .eq('user_id', userId)
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS))
    .maybeSingle();
  if (error) throw new Error(`读简介挂链状态失败：${error.message}`, { cause: error });
  const row = data as { status: PersistedBioLinkStatus; last_checked_date: string } | null;
  return row ? { status: row.status, lastCheckedDate: row.last_checked_date } : null;
}

/** 写入或更新已挂过链接用户的状态（missing/unknown 不落库）。 */
export async function upsertBioLinkState(
  userId: string,
  status: PersistedBioLinkStatus,
  checkedDate: string,
  nowIso: string
): Promise<void> {
  const payload: Record<string, string> = {
    user_id: userId,
    status,
    last_checked_date: checkedDate,
    last_checked_at: nowIso,
    updated_at: nowIso,
  };
  if (status === 'linked') payload.last_linked_at = nowIso;
  const { error } = await getDomainDb('features')
    .from('bio_link_states')
    .upsert(payload, { onConflict: 'user_id' })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw new Error(`写简介挂链状态失败：${error.message}`, { cause: error });
}

/** 每日后台巡检候选：仅返回已挂链、今日未查、今日未产/未领且池未满的用户。 */
export async function listScanCandidates(
  today: string,
  capCredits: number,
  limit: number
): Promise<BioLinkScanCandidate[]> {
  const { data, error } = await getDomainDb('features')
    .rpc('list_bio_link_scan_candidates', {
      p_today: today,
      p_cap_credits: capCredits,
      p_limit: limit,
    })
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) {
    throw new Error(`list_bio_link_scan_candidates 失败：${error.message}`, { cause: error });
  }
  const rows = (data ?? []) as Array<{ user_id: string; tg_id: string }>;
  return rows.map((row) => ({ userId: row.user_id, tgId: row.tg_id }));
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
