/**
 * 新用户畅聊默认模型选型（全量默认畅聊 + 2026-12-03 模型对比实验）：
 *
 * - 已有持久化选择（persistedModelId !== null）或畅聊当前未对该用户开放（!open）→ 返回 null（0 RPC）；
 * - 否则解析 2026-12-03 实验（control/treatment 均读取 params.default_free_model_id）；
 * - 若实验关闭、未命中、RPC 异常或参数非合法畅聊模型 ID → 回退全量畅聊基准模型（DEFAULT_FREE_ZONE_MODEL_ID）。
 *
 * 36h 试用期结束后的回切与下架兜底完全交由既有 settleFreeZoneSelection 处理。
 */
import {
  DEFAULT_FREE_ZONE_MODEL_ID,
  DefaultFreeZoneExperimentParamsSchema,
  EXP_FREE_ZONE_MODEL_20261203_KEY,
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

export async function resolveDefaultFreeModelId(
  userId: string,
  persistedModelId: string | null,
  open: boolean,
  resolver: ExperimentResolver = resolveExperiment
): Promise<string | null> {
  if (persistedModelId !== null || !open) return null;
  const resolved = await resolver(
    userId,
    EXP_FREE_ZONE_MODEL_20261203_KEY,
    DefaultFreeZoneExperimentParamsSchema,
    { persist: true }
  );
  const candidate = resolved?.params.default_free_model_id;
  return candidate && isFreeZoneModelId(candidate) ? candidate : DEFAULT_FREE_ZONE_MODEL_ID;
}
