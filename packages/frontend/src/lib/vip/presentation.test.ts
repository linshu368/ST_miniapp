import { describe, expect, it } from 'vitest';

import {
  billingFailureAction,
  checkinRewardLines,
  checkoutButtonLabel,
  formatDiscountLabel,
  formatTierQuote,
  formatTierVipNote,
  modelSwitchFeedback,
  orderBenefitLabel,
  publishedDiscountRate,
  resolveCheckoutSelection,
  selectionKey,
  shouldShowVipEntryBadge,
  supportsVipRenewal,
  vipExpiryImpactCopy,
  vipExpiryDisplayWindow,
  vipExpiryMembershipDetail,
  vipEntryExpiryLabel,
  vipEntryLabel,
  vipPlanTitle,
} from './presentation';

describe('discount and price display', () => {
  it('formats a server rate without assuming 88 or 95', () => {
    expect(formatDiscountLabel(0.8)).toBe('8折');
    expect(formatDiscountLabel(0.95)).toBe('9.5折');
    expect(formatDiscountLabel(0.88)).toBe('8.8折');
    expect(formatDiscountLabel(Number.NaN)).toBeNull();
    expect(formatDiscountLabel(Number.POSITIVE_INFINITY)).toBeNull();
    expect(formatDiscountLabel(1)).toBe('10折');
    expect(formatDiscountLabel(0)).toBeNull();
    expect(formatDiscountLabel(1.2)).toBeNull();
  });

  it('reads the published rate only when the catalog actually sent one', () => {
    expect(publishedDiscountRate([{ discount_rate: null }, { discount_rate: 0.8 }])).toBe(0.8);
    expect(publishedDiscountRate([{ discount_rate: null }])).toBeNull();
    expect(publishedDiscountRate(undefined)).toBeNull();
  });

  it('maps catalog quote fields and does not multiply a missing discount', () => {
    expect(
      formatTierQuote({
        original_credits: 12,
        discount_rate: 0.8,
        discounted_exact: 9.6,
        payable_credits: 10,
      })?.summary
    ).toBe('原价 12 星尘 × 8折 = 9.6，实扣 10 星尘/轮');
    expect(
      formatTierQuote({
        original_credits: 12,
        discount_rate: null,
        discounted_exact: null,
        payable_credits: 12,
      })?.summary
    ).toBe('当前价格 12 星尘/轮');
    expect(formatTierQuote({})).toBeNull();
  });

  it('shows only the server-provided payable amount beside each tier description', () => {
    expect(
      formatTierVipNote({
        payable_credits: 14,
      })
    ).toBe('实扣 14 星尘/轮');
    expect(
      formatTierVipNote({
        payable_credits: 5,
      })
    ).toBe('实扣 5 星尘/轮');
    expect(
      formatTierVipNote({
        payable_credits: 12,
      })
    ).toBe('实扣 12 星尘/轮');
  });
});

describe('entry badge and membership label', () => {
  it('shows the one-time badge only for a known non-member who has not opened it', () => {
    expect(
      shouldShowVipEntryBadge({
        statusKnown: true,
        active: false,
        entryBadgeVisible: true,
        discountLabel: '8折',
      })
    ).toBe(true);
    expect(
      shouldShowVipEntryBadge({
        statusKnown: true,
        active: true,
        entryBadgeVisible: true,
        discountLabel: '8折',
      })
    ).toBe(false);
    expect(
      shouldShowVipEntryBadge({
        statusKnown: true,
        active: false,
        entryBadgeVisible: false,
        discountLabel: '8折',
      })
    ).toBe(false);
    expect(
      shouldShowVipEntryBadge({
        statusKnown: false,
        active: false,
        entryBadgeVisible: true,
        discountLabel: '8折',
      })
    ).toBe(false);
    expect(
      shouldShowVipEntryBadge({
        statusKnown: true,
        active: false,
        entryBadgeVisible: true,
        discountLabel: null,
      })
    ).toBe(false);
  });

  it('uses a separate Shanghai expiry label for an active VIP entry', () => {
    expect(vipEntryLabel({ active: true, remaining_days: 12 })).toBe('VIP');
    expect(vipEntryExpiryLabel({ active: true, valid_until: '2026-09-24T16:00:00.000Z' })).toBe(
      '截止至 9月24日 24:00'
    );
    expect(
      vipEntryExpiryLabel({ active: false, valid_until: '2026-09-24T16:00:00.000Z' })
    ).toBeNull();
    expect(vipEntryLabel({ active: false, remaining_days: 3 })).toBe('VIP');
    expect(vipEntryLabel(null)).toBe('VIP');
  });

  it('formats the plan and expiry impact from server-owned benefits', () => {
    expect(vipPlanTitle('month')).toBe('VIP 月卡');
    expect(vipPlanTitle('week')).toBe('VIP 会员');
    expect(vipPlanTitle(null)).toBe('VIP 会员');
    expect(
      vipExpiryImpactCopy({
        text_discount_rate: 0.95,
        checkin_base_credits: 60,
        checkin_vip_credits: 150,
      })
    ).toEqual({
      // 本分支 checkin_vip_credits 是 VIP 绝对日额；折扣文案沿用上游「九五折」算法。
      checkin: { extra: '每日 150 星尘', fallback: '每日 60' },
      discount: '9.5折',
    });
    expect(vipExpiryImpactCopy(undefined)).toEqual({ checkin: null, discount: null });
  });

  it('uses reminder-specific membership detail only while the notification is current', () => {
    const status = {
      active: true,
      remaining_days: 3,
      last_plan_id: 'month' as const,
      valid_until: '2026-09-19T02:30:00.000Z',
    };
    expect(
      vipExpiryMembershipDetail(status, {
        metadata: {
          reminder_window: 'expiring_soon',
          observed_valid_until: '2026-09-19T02:30:00.000Z',
        },
      })
    ).toBe('3 天（至 09-19 到期）');
    expect(
      vipExpiryMembershipDetail(status, {
        metadata: {
          reminder_window: 'expires_today',
          observed_valid_until: '2026-09-19T02:30:00.000Z',
        },
      })
    ).toBe('今日到期（09-19 10:30）');
    expect(
      vipExpiryMembershipDetail(
        { ...status, remaining_days: 31, valid_until: '2026-10-17T02:30:00.000Z' },
        {
          metadata: {
            reminder_window: 'expiring_soon',
            observed_valid_until: '2026-09-19T02:30:00.000Z',
          },
        }
      )
    ).toBe('剩余 31 天');
  });

  it('treats next midnight as today 24:00 and switches stale reminder copy', () => {
    const status = {
      active: true,
      remaining_days: 1,
      last_plan_id: 'month' as const,
      valid_until: '2026-09-24T16:00:00.000Z',
    };
    const notification = {
      metadata: {
        reminder_window: 'expiring_soon' as const,
        observed_valid_until: '2026-09-27T16:00:00.000Z',
      },
    };
    const now = new Date('2026-09-24T06:30:00.000Z');

    expect(vipExpiryDisplayWindow(status, notification, now)).toBe('expires_today');
    expect(vipExpiryMembershipDetail(status, notification, now)).toBe('今日到期（09-24 24:00）');
  });
});

describe('checkout selection', () => {
  const creditPlans = [{ id: 'starter', price_cents: 600 }];
  const vipPlans = [
    { id: 'closed', price_cents: 1399, available: false },
    { id: 'month', price_cents: 2888, available: true },
  ];

  it('resolves the selected product by its kind and catalog', () => {
    expect(
      resolveCheckoutSelection({
        selectedKey: selectionKey('credits', 'starter'),
        creditPlans,
        vipPlans,
      })
    ).toMatchObject({ kind: 'credits', id: 'starter' });
    expect(
      resolveCheckoutSelection({
        selectedKey: selectionKey('vip', 'month'),
        creditPlans,
        vipPlans,
      })
    ).toMatchObject({ kind: 'vip', id: 'month', available: true });
    expect(
      resolveCheckoutSelection({
        selectedKey: selectionKey('credits', 'closed'),
        creditPlans,
        vipPlans,
      })
    ).toBeNull();
  });

  it('does not cross into another product when a page supplies its own catalog', () => {
    expect(
      resolveCheckoutSelection({
        selectedKey: selectionKey('vip', 'month'),
        creditPlans,
        vipPlans: [],
      })
    ).toBeNull();
    expect(
      resolveCheckoutSelection({
        selectedKey: selectionKey('credits', 'starter'),
        creditPlans: [],
        vipPlans,
      })
    ).toBeNull();
    expect(
      resolveCheckoutSelection({
        selectedKey: selectionKey('vip', 'month'),
        creditPlans: [],
        vipPlans: vipPlans.filter((plan) => plan.id === 'closed'),
      })
    ).toBeNull();
  });

  it('labels the pay button from the single selected product', () => {
    const vip = resolveCheckoutSelection({
      selectedKey: selectionKey('vip', 'month'),
      creditPlans,
      vipPlans,
    });
    expect(
      checkoutButtonLabel({
        pending: false,
        selection: vip,
        vipActive: true,
        creditsButtonText: '立即支付',
        vipVerb: 'immediate',
      })
    ).toBe('立即续费 ¥28.88');
    expect(
      checkoutButtonLabel({
        pending: false,
        selection: resolveCheckoutSelection({
          selectedKey: selectionKey('vip', 'closed'),
          creditPlans,
          vipPlans,
        }),
        vipActive: false,
        creditsButtonText: '立即支付',
      })
    ).toBe('VIP 购买暂未开放');
    expect(
      checkoutButtonLabel({
        pending: false,
        selection: resolveCheckoutSelection({
          selectedKey: selectionKey('credits', 'starter'),
          creditPlans,
          vipPlans,
        }),
        vipActive: true,
        creditsButtonText: '立即支付',
      })
    ).toBe('立即支付 ¥6');
  });
});

describe('check-in, model switch, and billing codes', () => {
  it('shows absolute VIP or non-VIP check-in lines from the server split', () => {
    expect(
      checkinRewardLines({ reward_credits: 150, base_reward_credits: 0, vip_reward_credits: 150 })
    ).toEqual(['VIP 签到 +150 星尘']);
    expect(
      checkinRewardLines({ reward_credits: 60, base_reward_credits: 60, vip_reward_credits: 0 })
    ).toEqual(['签到 +60 星尘']);
    expect(checkinRewardLines({ reward_credits: 40 })).toEqual(['星尘 +40 已到账。']);
    expect(
      checkinRewardLines({ reward_credits: 150, main_reward_credits: 150, bonus_reward_credits: 0 })
    ).toEqual(['通用星尘 +150']);
    expect(
      checkinRewardLines({
        reward_credits: 150,
        main_reward_credits: 50,
        bonus_reward_credits: 100,
      })
    ).toEqual(['专项星尘 +100', '通用星尘 +50']);
  });

  it('tells the user the next reply uses the new model while one is generating', () => {
    expect(modelSwitchFeedback(true)).toBe('模型已切换，下一条回复生效');
    expect(modelSwitchFeedback(false)).toBe('模型已切换');
  });

  it('maps stable error codes without reading the message', () => {
    expect(billingFailureAction('VIP_REQUIRED')).toEqual({ type: 'vip' });
    expect(billingFailureAction('MAIN_CREDITS_INSUFFICIENT')).toEqual({ type: 'main_wallet' });
    expect(billingFailureAction('insufficient_balance')).toEqual({ type: 'recharge' });
    expect(billingFailureAction('TOTAL_CREDITS_INSUFFICIENT')).toEqual({ type: 'recharge' });
    expect(billingFailureAction('标准模型需要会员')).toEqual({ type: 'unknown' });
    expect(billingFailureAction(undefined)).toEqual({ type: 'unknown' });
  });
});

describe('notifications, orders, and advanced image entry', () => {
  it('renews only when the notification carries a vip action', () => {
    expect(supportsVipRenewal({ kind: 'vip_expiry', action_path: '/vip' })).toBe(true);
    expect(supportsVipRenewal({ kind: null, action_path: '/vip' })).toBe(true);
    expect(supportsVipRenewal({ kind: null, action_path: null })).toBe(false);
  });

  it('labels vip orders from the snapshot instead of zero credits', () => {
    expect(
      orderBenefitLabel({
        product_type: 'vip',
        credits_amount: 0,
        bonus_credits: 0,
        vip_duration_days: 31,
        vip_bonus_credits: 3000,
      })
    ).toBe('31 天会员 · 赠送 3,000 专项星尘');
    expect(
      orderBenefitLabel({
        product_type: 'vip',
        credits_amount: 0,
        bonus_credits: 0,
        vip_duration_days: 31,
        vip_bonus_credits: 0,
        vip_bonus_main_credits: 3000,
      })
    ).toBe('31 天会员 · 赠送 3,000 通用星尘');
    expect(
      orderBenefitLabel({
        product_type: 'credits',
        credits_amount: 100,
        bonus_credits: 20,
      })
    ).toBe('120 星尘');
  });
});
