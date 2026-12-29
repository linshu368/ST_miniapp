import { describe, expect, it, vi } from 'vitest';
import { isFirstRechargePlanId, resolveFirstRechargeOffer } from './first-recharge-offer.js';

describe('first-recharge-offer', () => {
  const nowMs = Date.parse('2026-12-10T12:00:00Z');
  const recentCreatedAt = '2026-12-08T12:00:00Z';

  it('returns the ¥6.80 = 1,000 credits offer for newcomers without a paid order', async () => {
    const offer = await resolveFirstRechargeOffer({
      createdAt: recentCreatedAt,
      hasCompletedOrder: vi.fn().mockResolvedValue(false),
      nowMs,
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

  it('skips the order query once the 7-day window closed or the date is unusable', async () => {
    const hasCompletedOrder = vi.fn();
    for (const createdAt of ['2026-12-03T12:00:00Z', '2026-10-01T00:00:00Z', 'bad-date']) {
      expect(await resolveFirstRechargeOffer({ createdAt, hasCompletedOrder, nowMs })).toBeNull();
    }
    expect(hasCompletedOrder).not.toHaveBeenCalled();
  });

  it('blocks users who already completed a paid order', async () => {
    const offer = await resolveFirstRechargeOffer({
      createdAt: recentCreatedAt,
      hasCompletedOrder: vi.fn().mockResolvedValue(true),
      nowMs,
    });
    expect(offer).toBeNull();
  });

  it('surfaces order lookup failures so callers never sell on unknown history', async () => {
    await expect(
      resolveFirstRechargeOffer({
        createdAt: recentCreatedAt,
        hasCompletedOrder: vi.fn().mockRejectedValue(new Error('db down')),
        nowMs,
      })
    ).rejects.toThrow('db down');
  });
});
