import { describe, expect, it, vi } from 'vitest';
import { EXP_FIRST_RECHARGE_20261207_KEY } from '@miniapp/shared';
import { isFirstRechargePlanId, resolveFirstRechargeOffer } from './first-recharge-experiment.js';

describe('first-recharge-experiment (2026-12-07-first-recharge)', () => {
  const nowMs = Date.parse('2026-12-10T12:00:00Z');
  const recentCreatedAt = '2026-12-08T12:00:00Z';

  it('fast-paths old accounts (>30d) without RPC or order query', async () => {
    const resolver = vi.fn();
    const hasCompletedOrder = vi.fn();
    const offer = await resolveFirstRechargeOffer({
      userId: 'u-old',
      createdAt: '2026-10-01T00:00:00Z',
      hasCompletedOrder,
      nowMs,
      resolver,
    });
    expect(offer).toBeNull();
    expect(resolver).not.toHaveBeenCalled();
    expect(hasCompletedOrder).not.toHaveBeenCalled();
  });

  it('returns null for control group without querying orders', async () => {
    const resolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_FIRST_RECHARGE_20261207_KEY,
      variant: 'control',
      params: { enabled: false },
      overridden: false,
    });
    const hasCompletedOrder = vi.fn();
    const offer = await resolveFirstRechargeOffer({
      userId: 'u-ctrl',
      createdAt: recentCreatedAt,
      hasCompletedOrder,
      nowMs,
      resolver,
    });
    expect(offer).toBeNull();
    expect(hasCompletedOrder).not.toHaveBeenCalled();
  });

  it('returns ¥6.80 = 1,000 credits offer for eligible treatment newcomers', async () => {
    const resolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_FIRST_RECHARGE_20261207_KEY,
      variant: 'treatment',
      params: {
        enabled: true,
        plan_id: 'first-recharge-680',
        price_cents: 680,
        original_price_cents: 1000,
        credits_amount: 680,
        bonus_credits: 320,
        valid_days: 7,
      },
      overridden: false,
    });
    const hasCompletedOrder = vi.fn().mockResolvedValue(false);
    const offer = await resolveFirstRechargeOffer({
      userId: 'u-trt',
      createdAt: recentCreatedAt,
      hasCompletedOrder,
      nowMs,
      resolver,
    });
    expect(offer).toEqual({
      plan: {
        id: 'first-recharge-680',
        price_cents: 680,
        original_price_cents: 1000,
        credits_amount: 680,
        bonus_credits: 320,
        variant: 'recommended',
        badge_text: '新人首充 · 限购 1 次',
        sub_copy: '限时首充破冰特惠',
        highlight_text: '首充立赠 320 星尘',
      },
      expires_at: '2026-12-15T12:00:00.000Z',
    });
    expect(isFirstRechargePlanId('first-recharge-680')).toBe(true);
    expect(isFirstRechargePlanId('plan-entry-6')).toBe(false);
  });

  it('blocks users who already completed a paid order or exceeded valid_days', async () => {
    const resolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_FIRST_RECHARGE_20261207_KEY,
      variant: 'treatment',
      params: { enabled: true, valid_days: 7 },
      overridden: false,
    });

    expect(
      await resolveFirstRechargeOffer({
        userId: 'u-paid',
        createdAt: recentCreatedAt,
        hasCompletedOrder: vi.fn().mockResolvedValue(true),
        nowMs,
        resolver,
      })
    ).toBeNull();

    expect(
      await resolveFirstRechargeOffer({
        userId: 'u-expired',
        createdAt: '2026-12-01T12:00:00Z',
        hasCompletedOrder: vi.fn().mockResolvedValue(false),
        nowMs,
        resolver,
      })
    ).toBeNull();
  });
});
