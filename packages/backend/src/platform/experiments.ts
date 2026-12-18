/**
 * 通用增长 A/B 实验服务端解析模块（可长期复用）。
 *
 * 真相源在数据库 RPC `analytics.resolve_experiment_config(p_user_id, p_experiment_key, p_persist)`，
 * 保证 PostgreSQL 触发器/RPC（注册赠币、签到）与 Node 后端接口（签到预览、弹窗、模型引导等）
 * 对同一用户的分组 100% 一致。
 *
 * 容错策略（fail-open）：实验读取失败、超时或参数 schema 校验失败一律返回 null，
 * 自动回退主业务默认逻辑，绝不因实验服务抖动阻断核心链路。
 */
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { ExperimentVariantSchema, type ExperimentVariant } from '@miniapp/shared';
import { callDbFunction } from '../lib/db.js';
import { createLogger } from '../lib/logger.js';

const RESOLVE_TIMEOUT_MS = 1_500;

export interface ResolvedExperiment<TParams> {
  experimentKey: string;
  variant: ExperimentVariant;
  params: TParams;
  overridden: boolean;
}

/**
 * 与 PostgreSQL 17 `analytics.resolve_experiment_config` 逐字节一致的确定性分桶函数：
 * `sha256("${experimentKey}:${salt}:${userId}")` 前 4 字节无符号整数 % 10000（范围 0..9999）。
 */
export function computeExperimentBucket(
  experimentKey: string,
  salt: string,
  userId: string
): number {
  const normalizedSalt = salt.trim() || 'v1';
  const digest = createHash('sha256')
    .update(`${experimentKey}:${normalizedSalt}:${userId}`, 'utf8')
    .digest();
  return digest.readUInt32BE(0) % 10_000;
}

export function resolveExperimentVariantByBucket(
  experimentKey: string,
  salt: string,
  userId: string,
  splitBps: number
): ExperimentVariant {
  return computeExperimentBucket(experimentKey, salt, userId) < splitBps ? 'treatment' : 'control';
}

/**
 * 解析指定用户在某个 A/B 实验中的分组与参数。
 * - `persist = true`（默认）：首次命中写入 `analytics.experiment_assignments` 并冻结；
 * - `persist = false`：只读预览（例如签到页预览金额），不落曝光记录。
 */
export async function resolveExperiment<TParams>(
  userId: string,
  experimentKey: string,
  paramsSchema: z.ZodType<TParams>,
  options?: { persist?: boolean }
): Promise<ResolvedExperiment<TParams> | null> {
  const persist = options?.persist ?? true;
  try {
    const { data, error } = await callDbFunction<unknown>(
      Prisma.sql`analytics.resolve_experiment_config(
        p_user_id => ${userId}::uuid,
        p_experiment_key => ${experimentKey}::text,
        p_persist => ${persist}::boolean
      )`,
      AbortSignal.timeout(RESOLVE_TIMEOUT_MS)
    );

    if (error) {
      createLogger('growth').sys.warn(
        { err: error, event: 'growth.experiment.resolve_failed', userId, experimentKey },
        '读取 A/B 实验分组失败，已回退默认逻辑'
      );
      return null;
    }

    if (!data || typeof data !== 'object') return null;
    const raw = data as Record<string, unknown>;
    const variantParsed = ExperimentVariantSchema.safeParse(raw.variant);
    if (!variantParsed.success) return null;

    const paramsParsed = paramsSchema.safeParse(raw.params ?? {});
    if (!paramsParsed.success) {
      createLogger('growth').sys.warn(
        {
          event: 'growth.experiment.params_invalid',
          userId,
          experimentKey,
          variant: variantParsed.data,
        },
        'A/B 实验参数校验未通过，已回退默认逻辑'
      );
      return null;
    }

    return {
      experimentKey,
      variant: variantParsed.data,
      params: paramsParsed.data,
      overridden: raw.overridden === true,
    };
  } catch (err) {
    createLogger('growth').sys.warn(
      { err, event: 'growth.experiment.resolve_exception', userId, experimentKey },
      '读取 A/B 实验分组异常，已回退默认逻辑'
    );
    return null;
  }
}
