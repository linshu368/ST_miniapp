// 小说星尘单本解锁。存储见 migration 20261201_novel_paywall.sql：
// 解锁事实 = billing.usage_charges 一行（kind = novel_unlock，subject_id = 小说，status = charged），不另建表。
// billing.charge_novel_unlock 在同一事务里记这一行并经 apply_wallet_debit 扣钱（专项优先）；
// 一人一本只扣一次（数据库咨询锁 + 已解锁检查），余额不足不写行。每个调用 5 秒超时、不自动重试。

import { getDomainDb } from '../../lib/supabase.js';

const TIMEOUT_MS = 5_000;

export type NovelUnlockChargeStatus = 'charged' | 'already_charged' | 'insufficient';

export interface NovelUnlockChargeResult {
  status: NovelUnlockChargeStatus;
  mainCredits: number;
  bonusCredits: number;
}

const STATUSES = new Set<string>(['charged', 'already_charged', 'insufficient']);

const num = (value: unknown) => {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : 0;
};

export class NovelUnlockRepository {
  private readonly db = getDomainDb('billing');

  /** 走 usage_charges_subject_idx (kind, subject_id)：一本书的购买记录很少 */
  async isUnlocked(userId: string, novelId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from('usage_charges')
      .select('id')
      .eq('kind', 'novel_unlock')
      .eq('subject_id', novelId)
      .eq('user_id', userId)
      .eq('status', 'charged')
      .limit(1)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw new Error(`查询小说解锁记录失败：${error.message}`, { cause: error });
    return (data ?? []).length > 0;
  }

  async charge(input: {
    chargeId: string;
    userId: string;
    novelId: string;
    amount: number;
  }): Promise<NovelUnlockChargeResult> {
    const { data, error } = await this.db
      .rpc('charge_novel_unlock', {
        p_charge_id: input.chargeId,
        p_user_id: input.userId,
        p_novel_id: input.novelId,
        p_amount: input.amount,
      })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw new Error(`小说解锁扣费失败：${error.message}`, { cause: error });
    const result = (data ?? {}) as { status?: unknown; split?: Record<string, unknown> | null };
    if (typeof result.status !== 'string' || !STATUSES.has(result.status))
      throw new Error('小说解锁扣费失败：返回结果不完整');
    return {
      status: result.status as NovelUnlockChargeStatus,
      mainCredits: num(result.split?.main_credits),
      bonusCredits: num(result.split?.bonus_credits),
    };
  }
}
