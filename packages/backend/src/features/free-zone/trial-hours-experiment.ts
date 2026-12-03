/**
 * [EXP: 2026-12-03-trial-72h] 新用户畅聊试用时长对比实验（72 小时 vs 36 小时）：
 *
 * - 注册时间缺失、格式非法、或距今超过 14 天（超过 72h 试用 + 7 天 recentlyEnded 窗口）→ 返回 null（0 RPC）；
 * - 否则解析 2026-12-03-trial-72h，control=36 / treatment=72；
 * - 实验关闭、不满足 eligible_since 或任何异常 → fail-open 返回 null，沿用 free_zone_config.access.trial_hours。
 */
import {
  EXP_TRIAL_HOURS_20261203_KEY,
  TrialHoursExperimentParamsSchema,
  type TrialHoursExperimentParams,
} from '@miniapp/shared';
import { resolveExperiment, type ResolvedExperiment } from '../../platform/experiments.js';

const MAX_RELEVANT_USER_AGE_MS = 14 * 24 * 60 * 60 * 1000;

type TrialHoursResolver = (
  userId: string,
  experimentKey: string,
  paramsSchema: typeof TrialHoursExperimentParamsSchema,
  options?: { persist?: boolean }
) => Promise<ResolvedExperiment<TrialHoursExperimentParams> | null>;

export async function resolveTrialHoursOverride(
  userId: string,
  createdAt: string | null | undefined,
  options?: {
    nowMs?: number;
    resolver?: TrialHoursResolver;
  }
): Promise<number | null> {
  if (!createdAt) return null;
  const createdMs = Date.parse(createdAt);
  if (!Number.isFinite(createdMs)) return null;
  const nowMs = options?.nowMs ?? Date.now();
  if (nowMs - createdMs > MAX_RELEVANT_USER_AGE_MS) return null;

  const resolver = options?.resolver ?? resolveExperiment;
  try {
    const resolved = await resolver(
      userId,
      EXP_TRIAL_HOURS_20261203_KEY,
      TrialHoursExperimentParamsSchema,
      { persist: true }
    );
    const hours = resolved?.params.trial_hours;
    return typeof hours === 'number' && Number.isInteger(hours) && hours >= 1 && hours <= 720
      ? hours
      : null;
  } catch {
    return null;
  }
}
