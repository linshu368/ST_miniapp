/**
 * 新人首充包（¥6.80 = 1,000 星尘，注册 7 天内有效，限购 1 次）：
 *
 * - 只给注册在有效期内、且没有已完成付费订单的用户；超过有效期直接返回 null，不查单；
 * - 建单接口复用同一判定做服务端硬校验，防止前端绕过或重复购买。
 */
import type { FirstRechargeOffer } from '@miniapp/shared';

const DAY_MS = 24 * 60 * 60_000;
const VALID_DAYS = 7;

export const FIRST_RECHARGE_PLAN_PREFIX = 'first-recharge-';

const FIRST_RECHARGE_PLAN: FirstRechargeOffer['plan'] = {
  id: `${FIRST_RECHARGE_PLAN_PREFIX}680`,
  price_cents: 680,
  original_price_cents: 1000,
  credits_amount: 680,
  bonus_credits: 320,
  variant: 'recommended',
  badge_text: '新人首充 · 限购 1 次',
  sub_copy: '限时首充破冰特惠',
  highlight_text: '首充立赠 320 星尘',
};

export class FirstRechargeIneligibleError extends Error {
  constructor() {
    super('新人首充特惠已失效或已使用');
    this.name = 'FirstRechargeIneligibleError';
  }
}

export function isFirstRechargePlanId(planId: string): boolean {
  return planId.startsWith(FIRST_RECHARGE_PLAN_PREFIX);
}

export async function resolveFirstRechargeOffer(input: {
  createdAt: string;
  hasCompletedOrder: () => Promise<boolean>;
  nowMs?: number;
}): Promise<FirstRechargeOffer | null> {
  const createdMs = Date.parse(input.createdAt);
  const nowMs = input.nowMs ?? Date.now();
  const expiresAtMs = createdMs + VALID_DAYS * DAY_MS;
  if (!Number.isFinite(createdMs) || nowMs < createdMs || nowMs >= expiresAtMs) return null;
  if (await input.hasCompletedOrder()) return null;
  return { plan: { ...FIRST_RECHARGE_PLAN }, expires_at: new Date(expiresAtMs).toISOString() };
}
