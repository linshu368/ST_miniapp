/**
 * [EXP: 2026-12-10-premium-first5] [EXP: 2026-12-29-premium-first20] 新用户前 N 轮（默认 5 轮）静默升级强模型实验：
 *
 * - 仅在畅聊轮次（resolveFreeZoneTurn 确认畅聊可用后）触发分桶，Control 与 Treatment 在同一触发点入组；
 * - Control（params.enabled !== true）零额外查询，直接返回原畅聊模型；
 * - Treatment 按账号维度统计 experience.chat_history 中已完成（status = 'success'）的回复轮数；
 *   少于 max_turns 时，静默路由到目录里指定的付费模型（默认 Gemini 3 Flash）；
 * - 计费上下文保留 freeZone（candidateId = 'exp-premium-first5'）：0 扣星尘、免余额预检、
 *   ops.llm_calls 独立记账；modelDisplayName 沿用原免费模型，前端与消费记录零暴露；
 * - 兜底沿用畅聊免费兜底，付费模型超时或出错时自动回落免费模型；任何查询/配置异常 fail-open 回落免费模型。
 */
import {
  DEFAULT_FALLBACK_TOKEN_TIMEOUT_MS,
  DEFAULT_FIRST_TOKEN_DEADLINE_MS,
  DEFAULT_FIRST_TOKEN_TIMEOUT_MS,
  DEFAULT_FIRST_TOKEN_TIMEOUT_RATE_TARGET,
  EXP_PREMIUM_FIRST20_20261229_KEY,
  EXP_PREMIUM_FIRST20_CANDIDATE_ID,
  EXP_PREMIUM_FIRST5_20261210_KEY,
  EXP_PREMIUM_FIRST5_CANDIDATE_ID,
  FIRST_TOKEN_FALLBACK_MODEL_ID,
  PremiumFirst5ExperimentParamsSchema,
  pickKeySlot,
  resolveFallbackProviders,
  type ModelCatalog,
  type ModelCatalogModel,
  type PremiumFirst5ExperimentParams,
} from '@miniapp/shared';
import { prisma } from '../../lib/db.js';
import { createLogger } from '../../lib/logger.js';
import { resolveExperiment, type ResolvedExperiment } from '../../platform/experiments.js';
import type { fetchModelCatalogSnapshot } from '../../platform/model-tiers.js';
import type { ResolvedModel } from '../generation/types.js';

const DEFAULT_MAX_TURNS = 5;
const TURN_COUNT_TIMEOUT_MS = 1_500;
const log = createLogger('growth');

type PremiumFirst5Resolver = (
  userId: string,
  experimentKey: string,
  paramsSchema: typeof PremiumFirst5ExperimentParamsSchema,
  options?: { persist?: boolean }
) => Promise<ResolvedExperiment<PremiumFirst5ExperimentParams> | null>;

type SuccessfulTurnCounter = (userId: string, limit: number) => Promise<number>;

async function countUserSuccessfulTurns(userId: string, limit: number): Promise<number> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const rows = await Promise.race([
      prisma.$queryRaw<Array<{ turns: number }>>`
        SELECT count(*)::int AS turns
        FROM (
          SELECT 1
          FROM experience.chat_history h
          WHERE h.user_id = ${userId}::uuid
            AND h.status = 'success'
            AND NOT EXISTS (
              SELECT 1 FROM experience.chat_sessions ts
              WHERE ts.id = h.session_id AND ts.creator_test
            )
            -- 接手续章复制进来的轮次不是自己聊的
            AND NOT EXISTS (
              SELECT 1 FROM experience.continuation_seed_sessions seed WHERE seed.session_id = h.session_id
            )
          LIMIT ${limit}
        ) t`,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('premium-first5 turn count timed out')),
          TURN_COUNT_TIMEOUT_MS
        );
      }),
    ]);
    return rows[0]?.turns ?? 0;
  } finally {
    clearTimeout(timer);
  }
}

function findEnabledCatalogModel(
  catalog: ModelCatalog,
  modelId: string
): ModelCatalogModel | undefined {
  for (const tier of catalog.tiers) {
    const found = tier.models.find((model) => model.id === modelId && model.enabled);
    if (found) return found;
  }
  return undefined;
}

export async function applyPremiumFirst5Experiment(input: {
  userId: string;
  baseModel: ResolvedModel;
  catalogSnapshot: Awaited<ReturnType<typeof fetchModelCatalogSnapshot>>;
  resolver?: PremiumFirst5Resolver;
  countSuccessfulTurns?: SuccessfulTurnCounter;
}): Promise<ResolvedModel> {
  const resolver = input.resolver ?? resolveExperiment;
  const resolved =
    (await resolver(
      input.userId,
      EXP_PREMIUM_FIRST20_20261229_KEY,
      PremiumFirst5ExperimentParamsSchema,
      { persist: true }
    )) ??
    (await resolver(
      input.userId,
      EXP_PREMIUM_FIRST5_20261210_KEY,
      PremiumFirst5ExperimentParamsSchema,
      { persist: true }
    ));
  if (!resolved || resolved.params.enabled !== true) return input.baseModel;

  const paidModelId = resolved.params.paid_model_id;
  if (!paidModelId) return input.baseModel;

  const paidModel = findEnabledCatalogModel(input.catalogSnapshot.catalog, paidModelId);
  if (!paidModel) {
    log.sys.warn(
      {
        event: 'growth.premium_first5.model_unavailable',
        userId: input.userId,
        paidModelId,
      },
      '前 5 轮实验目标模型不在架或已禁用，已静默回落畅聊模型'
    );
    return input.baseModel;
  }

  const maxTurns = resolved.params.max_turns ?? DEFAULT_MAX_TURNS;
  const counter = input.countSuccessfulTurns ?? countUserSuccessfulTurns;
  let completedTurns: number;
  try {
    completedTurns = await counter(input.userId, maxTurns);
  } catch (err) {
    log.sys.warn(
      {
        err,
        event: 'growth.premium_first5.turn_count_failed',
        userId: input.userId,
      },
      '前 5 轮实验轮次统计失败，已静默回落畅聊模型'
    );
    return input.baseModel;
  }

  if (completedTurns >= maxTurns) return input.baseModel;

  const { catalog, version } = input.catalogSnapshot;
  const keySlot = pickKeySlot(paidModel);
  const baseBilling = input.baseModel.billingContext;

  return {
    modelId: paidModel.id,
    provider: paidModel.provider,
    providerModelId: paidModel.provider_model_id,
    openRouterModelId: paidModel.openrouter_model_id,
    ...(keySlot ? { keySlot } : {}),
    tier: null,
    entitlement: input.baseModel.entitlement,
    billingContext: {
      modelId: paidModel.id,
      modelDisplayName: baseBilling?.modelDisplayName ?? paidModel.display_name,
      provider: paidModel.provider,
      providerModelId: paidModel.provider_model_id,
      openRouterModelId: paidModel.openrouter_model_id,
      modelTier: null,
      catalogVersion: version,
      freeZone: {
        candidateId:
          resolved.experimentKey === EXP_PREMIUM_FIRST20_20261229_KEY &&
          resolved.variant === 'treatment'
            ? EXP_PREMIUM_FIRST20_CANDIDATE_ID
            : EXP_PREMIUM_FIRST5_CANDIDATE_ID,
        originalCredits: baseBilling?.freeZone?.originalCredits ?? 0,
      },
    },
    firstTokenPolicy: {
      ...(input.baseModel.firstTokenPolicy ?? {
        fallbackModelId: catalog.fallback_model_id ?? FIRST_TOKEN_FALLBACK_MODEL_ID,
        fallbackProviders: resolveFallbackProviders(catalog),
        fallbackTimeoutMs: catalog.fallback_timeout_ms ?? DEFAULT_FALLBACK_TOKEN_TIMEOUT_MS,
        timeoutRateTarget:
          catalog.first_token_timeout_rate_target ?? DEFAULT_FIRST_TOKEN_TIMEOUT_RATE_TARGET,
        catalogVersion: version,
      }),
      timeoutMs: paidModel.first_token_timeout_ms ?? DEFAULT_FIRST_TOKEN_TIMEOUT_MS,
      deadlineMs:
        paidModel.first_token_deadline_ms ??
        catalog.first_token_deadline_ms ??
        DEFAULT_FIRST_TOKEN_DEADLINE_MS,
    },
    ...(input.baseModel.freeZoneSwitch ? { freeZoneSwitch: input.baseModel.freeZoneSwitch } : {}),
  };
}
