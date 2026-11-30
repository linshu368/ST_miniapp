/**
 * [EXP: exp_default_free_zone] 实验二一次性接入模块（跑完可整体移除）：
 *
 * 新用户尚未持久化任何模型选择（selected_model_id === null）时，解析 exp_default_free_zone：
 * - treatment 且配置了合法的畅聊免费模型 ID（如 free-gemini-3-flash-preview）→ 返回该模型 ID；
 * - 已有持久化选择、control、实验关闭、老用户、或 RPC 异常 → 返回 null（沿用默认付费模型）。
 *
 * 36h 试用期结束后的回切与下架兜底完全交由既有 settleFreeZoneSelection 处理。
 */
import {
  DefaultFreeZoneExperimentParamsSchema,
  EXP_DEFAULT_FREE_ZONE_KEY,
  isFreeZoneModelId,
  type DefaultFreeZoneExperimentParams,
} from '@miniapp/shared';
import { resolveExperiment, type ResolvedExperiment } from '../../platform/experiments.js';

type ExperimentResolver = (
  userId: string,
  experimentKey: string,
  paramsSchema: typeof DefaultFreeZoneExperimentParamsSchema,
  options?: { persist?: boolean }
) => Promise<ResolvedExperiment<DefaultFreeZoneExperimentParams> | null>;

export async function resolveExperimentDefaultFreeModelId(
  userId: string,
  persistedModelId: string | null,
  resolver: ExperimentResolver = resolveExperiment
): Promise<string | null> {
  if (persistedModelId !== null) return null;
  const resolved = await resolver(
    userId,
    EXP_DEFAULT_FREE_ZONE_KEY,
    DefaultFreeZoneExperimentParamsSchema,
    { persist: true }
  );
  if (!resolved || resolved.variant !== 'treatment') return null;
  const candidate = resolved.params.default_free_model_id;
  return candidate && isFreeZoneModelId(candidate) ? candidate : null;
}
