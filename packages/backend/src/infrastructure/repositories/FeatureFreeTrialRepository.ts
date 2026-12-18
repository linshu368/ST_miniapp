/**
 * 免费体验仓库
 */

import { Prisma } from '@prisma/client';
import {
  DEFAULT_FEATURE_FREE_TRIAL_LIMIT,
  FeatureFreeTrialFactSchema,
  FeatureFreeTrialFeatureSchema,
  resolveFeatureFreeTrialLimit,
  summarizeFeatureFreeTrialQuota,
  type FeatureFreeTrialFeature,
  type FeatureFreeTrialQuotaView,
} from '@miniapp/shared';
import { callDbFunction, queryRestShapedRows } from '../../lib/db.js';

const FREE_TRIAL_TIMEOUT_MS = 5_000;

interface FreeTrialRpcResult {
  ok?: boolean;
  status?: string;
  code?: string;
  message?: string;
  fact?: unknown;
  quota?: unknown;
}

interface FreeTrialFactRow {
  feature: FeatureFreeTrialFeature;
  reference_id: string;
  ordinal: number;
  status: 'reserved' | 'consumed' | 'released';
}

export type FreeTrialReservationResult =
  | {
      ok: true;
      status: 'reserved' | 'already_reserved' | 'already_consumed';
      fact: FreeTrialFactRow;
      quota: FeatureFreeTrialQuotaView;
    }
  | { ok: false; code: string; message: string };

/**
 * 免费体验仓库
 */
export class FeatureFreeTrialRepository {
  /**
   * 查询免费体验额度
   * @param userId 用户 ID
   * @param feature 免费体验特征
   * @returns 免费体验额度
   */
  async quota(
    userId: string,
    feature: FeatureFreeTrialFeature,
    limit = DEFAULT_FEATURE_FREE_TRIAL_LIMIT
  ): Promise<FeatureFreeTrialQuotaView> {
    const resolvedLimit = resolveFeatureFreeTrialLimit(limit);
    await this.reclaimExpired(userId, feature);
    const rows = await queryRestShapedRows<{
      ordinal: number;
      status: 'reserved' | 'consumed' | 'released';
    }>(
      Prisma.sql`
        select ordinal, status
        from billing.feature_free_trials
        where user_id = ${userId}::uuid and feature = ${feature}
      `,
      AbortSignal.timeout(FREE_TRIAL_TIMEOUT_MS)
    ).catch((error: unknown) => {
      throw new Error(`查询免费体验额度失败：${(error as Error).message}`, { cause: error });
    });

    const summarized = summarizeFeatureFreeTrialQuota({
      feature,
      facts: rows,
      limit: resolvedLimit,
    });
    if (!summarized.ok) {
      throw new Error(`免费体验额度状态异常：${summarized.code}`);
    }
    return summarized.quota;
  }

  /**
   * 预留免费体验额度
   * @param input 预留免费体验额度输入
   * @returns 预留免费体验额度结果
   */
  async reserve(input: {
    userId: string;
    feature: FeatureFreeTrialFeature;
    referenceId: string;
    ttlSeconds?: number;
  }): Promise<FreeTrialReservationResult> {
    const feature = FeatureFreeTrialFeatureSchema.parse(input.feature);
    const ttlSeconds = input.ttlSeconds ?? 900;
    const { data, error } = await callDbFunction<FreeTrialRpcResult>(
      Prisma.sql`billing.reserve_feature_free_trial(
        p_user_id => ${input.userId}::uuid,
        p_feature => ${feature}::text,
        p_reference_id => ${input.referenceId}::text,
        p_ttl_seconds => ${ttlSeconds}::integer
      )`,
      AbortSignal.timeout(FREE_TRIAL_TIMEOUT_MS)
    );
    if (error) throw new Error(`预留免费体验额度失败：${error.message}`, { cause: error });
    return parseReservationResult((data ?? {}) as FreeTrialRpcResult);
  }

  /**
   * 释放免费体验额度
   * @param input 释放免费体验额度输入
   * @returns 释放免费体验额度结果
   */
  async release(input: {
    userId: string;
    feature: FeatureFreeTrialFeature;
    referenceId: string;
  }): Promise<void> {
    const { error } = await callDbFunction<unknown>(
      Prisma.sql`billing.release_feature_free_trial(
        p_user_id => ${input.userId}::uuid,
        p_feature => ${input.feature}::text,
        p_reference_id => ${input.referenceId}::text
      )`,
      AbortSignal.timeout(FREE_TRIAL_TIMEOUT_MS)
    );
    if (error) throw new Error(`释放免费体验额度失败：${error.message}`, { cause: error });
  }

  /**
   * 回收过期免费体验额度
   * @param userId 用户 ID
   * @param feature 免费体验特征
   * @returns 回收过期免费体验额度结果
   */
  private async reclaimExpired(userId: string, feature: FeatureFreeTrialFeature): Promise<void> {
    const { error } = await callDbFunction<number>(
      Prisma.sql`billing.reclaim_expired_feature_free_trials(
        p_user_id => ${userId}::uuid,
        p_feature => ${feature}::text
      )`,
      AbortSignal.timeout(FREE_TRIAL_TIMEOUT_MS)
    );
    if (error) throw new Error(`回收过期免费体验额度失败：${error.message}`, { cause: error });
  }
}

/**
 * 空免费体验额度
 * @param feature 免费体验特征
 * @returns 空免费体验额度
 */
export function emptyFreeTrialQuota(
  feature: FeatureFreeTrialFeature,
  limit = DEFAULT_FEATURE_FREE_TRIAL_LIMIT
): FeatureFreeTrialQuotaView {
  const resolvedLimit = resolveFeatureFreeTrialLimit(limit);
  return {
    feature,
    free_trial_limit: resolvedLimit,
    free_trials_used: 0,
    free_trials_reserved: 0,
    free_trials_remaining: resolvedLimit,
    next_trial_ordinal: resolvedLimit > 0 ? 1 : null,
  };
}

/**
 * 解析免费体验预留结果
 * @param value 免费体验预留结果
 * @returns 免费体验预留结果
 */
function parseReservationResult(value: FreeTrialRpcResult): FreeTrialReservationResult {
  if (value.ok === false) {
    return {
      ok: false,
      code: typeof value.code === 'string' ? value.code : 'FEATURE_FREE_TRIAL_INVALID_STATE',
      message: typeof value.message === 'string' ? value.message : 'free trial reservation failed',
    };
  }
  const fact = FeatureFreeTrialFactSchema.parse(value.fact);
  const quota = value.quota
    ? (value.quota as FeatureFreeTrialQuotaView)
    : emptyFreeTrialQuota(fact.feature);
  const status =
    value.status === 'already_reserved' || value.status === 'already_consumed'
      ? value.status
      : 'reserved';
  return { ok: true, status, fact, quota };
}
