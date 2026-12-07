/**
 * [EXP: 2026-12-07-first-recharge] 新人首充破冰包实验（¥6.80 = 1,000 星尘，限购 1 次，7 天有效）：
 *
 * - 仅对命中实验 treatment、注册在有效天数内、且历史 completed 付费订单数为 0 的用户生效；
 * - 超过 30 天老用户直接快路径返回 null（0 RPC、0 查单）；
 * - 建单接口复用同一判定逻辑做服务端硬校验，防止前端绕过或重复购买。
 */
import {
  EXP_FIRST_RECHARGE_20261207_KEY,
  FirstRechargeExperimentParamsSchema,
  type FirstRechargeExperimentParams,
  type FirstRechargeOffer,
} from '@miniapp/shared';
import { resolveExperiment, type ResolvedExperiment } from '../../../platform/experiments.js';

const DAY_MS = 24 * 60 * 60_000;
const MAX_ACCOUNT_AGE_MS = 30 * DAY_MS;

const DEFAULT_PLAN_ID = 'first-recharge-680';
const DEFAULT_PRICE_CENTS = 680;
const DEFAULT_ORIGINAL_PRICE_CENTS = 1000;
const DEFAULT_CREDITS_AMOUNT = 680;
const DEFAULT_BONUS_CREDITS = 320;
const DEFAULT_VALID_DAYS = 7;

export const FIRST_RECHARGE_PLAN_PREFIX = 'first-recharge-';

export class FirstRechargeIneligibleError extends Error {
  constructor() {
    super('新人首充特惠已失效或已使用');
    this.name = 'FirstRechargeIneligibleError';
  }
}

export function isFirstRechargePlanId(planId: string): boolean {
  return planId.startsWith(FIRST_RECHARGE_PLAN_PREFIX);
}

type FirstRechargeResolver = (
  userId: string,
  experimentKey: string,
  paramsSchema: typeof FirstRechargeExperimentParamsSchema,
  options?: { persist?: boolean }
) => Promise<ResolvedExperiment<FirstRechargeExperimentParams> | null>;

export async function resolveFirstRechargeOffer(input: {
  userId: string;
  createdAt: string;
  hasCompletedOrder: () => Promise<boolean>;
  nowMs?: number;
  resolver?: FirstRechargeResolver;
}): Promise<FirstRechargeOffer | null> {
  const createdMs = Date.parse(input.createdAt);
  const nowMs = input.nowMs ?? Date.now();
  const ageMs = nowMs - createdMs;
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > MAX_ACCOUNT_AGE_MS) {
    return null;
  }

  const resolver = input.resolver ?? resolveExperiment;
  let resolved: ResolvedExperiment<FirstRechargeExperimentParams> | null = null;
  try {
    resolved = await resolver(
      input.userId,
      EXP_FIRST_RECHARGE_20261207_KEY,
      FirstRechargeExperimentParamsSchema,
      { persist: true }
    );
  } catch {
    return null;
  }

  if (!resolved || resolved.params.enabled !== true) {
    return null;
  }

  const validDays = resolved.params.valid_days ?? DEFAULT_VALID_DAYS;
  const expiresAtMs = createdMs + validDays * DAY_MS;
  if (nowMs >= expiresAtMs) {
    return null;
  }

  if (await input.hasCompletedOrder()) {
    return null;
  }

  const planId = resolved.params.plan_id ?? DEFAULT_PLAN_ID;
  const priceCents = resolved.params.price_cents ?? DEFAULT_PRICE_CENTS;
  const originalPriceCents = resolved.params.original_price_cents ?? DEFAULT_ORIGINAL_PRICE_CENTS;
  const creditsAmount = resolved.params.credits_amount ?? DEFAULT_CREDITS_AMOUNT;
  const bonusCredits = resolved.params.bonus_credits ?? DEFAULT_BONUS_CREDITS;

  return {
    plan: {
      id: planId,
      price_cents: priceCents,
      original_price_cents: originalPriceCents > priceCents ? originalPriceCents : null,
      credits_amount: creditsAmount,
      bonus_credits: bonusCredits,
      variant: 'recommended',
      badge_text: '新人首充 · 限购 1 次',
      sub_copy: '限时首充破冰特惠',
      highlight_text:
        bonusCredits > 0 ? `首充立赠 ${bonusCredits.toLocaleString('en-US')} 星尘` : null,
    },
    expires_at: new Date(expiresAtMs).toISOString(),
  };
}
