import { describe, expect, it } from 'vitest';

import {
  BillingGatingErrorCodeSchema,
  FEATURE_FREE_TRIAL_LIMIT,
  resolveFeatureFreeTrialLimit,
  GetModelCatalogDataSchema,
  PaymentProductTypeSchema,
  PublicModelCatalogSchema,
  VIP_PLAN_COMMERCIAL_TERMS,
  VIP_TEXT_DISCOUNT_RATE,
  VipPlanSchema,
  VipStatusSchema,
  WalletAmountSplitSchema,
  allocateWalletDebit,
  allocateWalletRefund,
  assertWalletPolicyForCapability,
  canonicalVipPlanTerms,
  createWalletAmountSplit,
  createWalletBalanceSplit,
  getNextDailyCheckinAt,
  isConsistentWalletBalance,
  isFeatureFreeTrialExhausted,
  isVipActiveAt,
  isVipPlanId,
  paymentProductTypeForPlanId,
  quoteTextModelUsage,
  remainingVipDisplayDays,
  resolveBillableCapabilityRules,
  roundHalfUpToInteger,
  summarizeFeatureFreeTrialQuota,
} from '../index.js';

describe('daily check-in calendar boundary', () => {
  it.each([
    ['2026-10-30T15:59:59.999Z', '2026-10-30T16:00:00.000Z'],
    ['2026-10-30T16:00:00.000Z', '2026-10-31T16:00:00.000Z'],
    ['2026-10-30T23:00:00+08:00', '2026-10-30T16:00:00.000Z'],
    ['2026-10-31T15:59:00.000Z', '2026-10-31T16:00:00.000Z'],
    ['2026-12-31T15:59:59.999Z', '2026-12-31T16:00:00.000Z'],
    ['2026-12-31T16:00:00.000Z', '2027-01-01T16:00:00.000Z'],
  ])('resets at the next Beijing midnight after %s', (claimedAt, expected) => {
    expect(getNextDailyCheckinAt(claimedAt)).toBe(expected);
  });

  it('rejects invalid timestamps instead of unlocking a claim', () => {
    expect(() => getNextDailyCheckinAt('invalid')).toThrow('invalid checkin timestamp');
  });
});

describe('creator self text pricing', () => {
  it.each([
    ['light', false, 0.95, 60, 'creator', 'main_then_bonus'],
    ['standard', false, 0.95, 60, 'creator', 'main_only'],
    ['standard', true, 0.95, 60, 'creator', 'main_only'],
    ['standard', true, 0.6, 60, 'creator', 'main_only'],
    ['standard', true, 0.5, 50, 'vip', 'main_only'],
  ] as const)(
    'takes the better rate without stacking for non-premium tiers (tier=%s, VIP=%s, rate=%s)',
    (tier, isVip, rate, expected, source, walletPolicy) => {
      const result = quoteTextModelUsage({
        original_credits: 100,
        is_vip: isVip,
        is_free_round: false,
        tier,
        discount_rate: rate,
        creator_self: true,
      });
      expect(result).toMatchObject({
        ok: true,
        value: {
          payable_credits: expected,
          discount_source: source,
          requires_vip: false,
          wallet_policy: walletPolicy,
        },
      });
    }
  );
  it('excludes premium tier from creator self discount while keeping VIP fallback', () => {
    const nonVip = quoteTextModelUsage({
      original_credits: 55,
      is_vip: false,
      is_free_round: false,
      tier: 'premium',
      discount_rate: 0.95,
      creator_self: true,
    });
    expect(nonVip).toMatchObject({
      ok: true,
      value: {
        payable_credits: 55,
        discount_applied: false,
        discount_rate: null,
        requires_vip: false,
        wallet_policy: 'main_only',
      },
    });
    expect(nonVip.ok && nonVip.value.discount_source).toBeUndefined();

    const vip = quoteTextModelUsage({
      original_credits: 55,
      is_vip: true,
      is_free_round: false,
      tier: 'premium',
      discount_rate: 0.95,
      creator_self: true,
    });
    expect(vip).toMatchObject({
      ok: true,
      value: {
        payable_credits: 52,
        discount_applied: true,
        discount_rate: 0.95,
        requires_vip: false,
        wallet_policy: 'main_only',
      },
    });
    expect(vip.ok && vip.value.discount_source).toBeUndefined();
  });
  it('free remains zero and an exhausted small price uses the same rounding', () => {
    expect(
      quoteTextModelUsage({
        original_credits: 15,
        is_vip: false,
        is_free_round: false,
        tier: 'light',
        creator_self: true,
      })
    ).toMatchObject({ ok: true, value: { payable_credits: 9 } });
    expect(
      quoteTextModelUsage({
        original_credits: 1,
        is_vip: false,
        is_free_round: false,
        tier: 'light',
        creator_self: true,
      })
    ).toMatchObject({ ok: true, value: { payable_credits: 1 } });
    expect(
      quoteTextModelUsage({
        original_credits: 15,
        is_vip: true,
        is_free_round: true,
        tier: 'light',
        creator_self: true,
      })
    ).toMatchObject({ ok: true, value: { payable_credits: 0 } });
  });
  it('private cards (creator_self false) keep the VIP rate only, or the full price', () => {
    const vip = quoteTextModelUsage({
      original_credits: 100,
      is_vip: true,
      is_free_round: false,
      tier: 'premium',
      discount_rate: 0.95,
      creator_self: false,
    });
    expect(vip).toMatchObject({ ok: true, value: { payable_credits: 95, discount_rate: 0.95 } });
    expect(vip.ok && vip.value.discount_source).toBeUndefined();
    expect(
      quoteTextModelUsage({
        original_credits: 100,
        is_vip: false,
        is_free_round: false,
        tier: 'premium',
        creator_self: false,
      })
    ).toMatchObject({ ok: true, value: { payable_credits: 100, discount_applied: false } });
  });
});
import type {
  GetPaymentPlansData,
  NotificationItem,
  PaymentOrder,
  PostDailyCheckinData,
  WalletSpendingRecord,
} from '../index.js';

const monthPlan = {
  id: 'month' as const,
  price_cents: 200,
  duration_days: 31,
  bonus_credits: 3000,
  title: '月卡',
  description: '31 天 VIP，赠送专项星尘',
  badge_text: '赠送 3000',
  available: true,
};

const legacyPaymentOrder: PaymentOrder = {
  id: 'TG_1_1_a',
  status: 'completed',
  payment_type: 'wxpay',
  amount_cents: 600,
  credits_amount: 600,
  bonus_credits: 0,
  created_at: '2026-09-01T00:00:00.000Z',
  expires_at: '2026-09-01T00:30:00.000Z',
  paid_at: '2026-09-01T00:01:00.000Z',
  provider_transaction_id: 'wx_1',
  settled_by: 'webhook',
};

describe('VIP plans and membership', () => {
  it('keeps the canonical month terms as the safe default; week is gone', () => {
    expect(VipPlanSchema.parse(monthPlan)).toMatchObject(VIP_PLAN_COMMERCIAL_TERMS.month);
    expect(VipPlanSchema.safeParse({ ...monthPlan, id: 'week' }).success).toBe(false);
    expect(isVipPlanId('week')).toBe(false);
    expect(canonicalVipPlanTerms('month')).toEqual({
      id: 'month',
      price_cents: 200,
      duration_days: 31,
      bonus_credits: 3000,
    });
  });

  it('accepts published plan terms inside the shared bounds', () => {
    expect(
      VipPlanSchema.safeParse({ ...monthPlan, duration_days: 30, price_cents: 100 }).success
    ).toBe(true);
    expect(VipPlanSchema.safeParse({ ...monthPlan, price_cents: 1 }).success).toBe(true);
    expect(VipPlanSchema.safeParse({ ...monthPlan, price_cents: 0 }).success).toBe(false);
    expect(VipPlanSchema.safeParse({ ...monthPlan, duration_days: 0 }).success).toBe(false);
    expect(VipPlanSchema.safeParse({ ...monthPlan, price_cents: 1.5 }).success).toBe(false);
  });

  it('treats remaining_days as display-only while activity uses valid_until', () => {
    const now = '2026-09-21T00:00:00.000Z';
    expect(remainingVipDisplayDays('2026-09-22T00:00:00.000Z', now)).toBe(1);
    expect(remainingVipDisplayDays('2026-09-21T00:00:01.000Z', now)).toBe(1);
    expect(remainingVipDisplayDays(now, now)).toBe(0);
    expect(remainingVipDisplayDays('2026-09-20T23:59:59.000Z', now)).toBe(0);
    expect(isVipActiveAt('2026-09-21T00:00:01.000Z', now)).toBe(true);
    expect(isVipActiveAt(now, now)).toBe(false);
    expect(isVipActiveAt(null, now)).toBe(false);
    expect(
      VipStatusSchema.parse({
        active: false,
        valid_from: null,
        valid_until: null,
        remaining_days: 0,
        last_plan_id: null,
        entry_badge_visible: true,
      }).entry_badge_visible
    ).toBe(true);
  });

  it('accepts additive benefit previews for non-members and rejects invalid advertised values', () => {
    const status = {
      active: false,
      valid_from: null,
      valid_until: null,
      remaining_days: 0,
      last_plan_id: null,
      entry_badge_visible: true,
    };
    const benefits = {
      text_discount_rate: 0.95,
      checkin_base_credits: 60,
      checkin_vip_credits: 60,
    };
    expect(VipStatusSchema.parse(status).benefits).toBeUndefined();
    expect(VipStatusSchema.parse({ ...status, benefits }).benefits).toEqual(benefits);
    expect(
      VipStatusSchema.safeParse({ ...status, benefits: { ...benefits, text_discount_rate: 0 } })
        .success
    ).toBe(false);
    expect(
      VipStatusSchema.safeParse({ ...status, benefits: { ...benefits, checkin_vip_credits: -1 } })
        .success
    ).toBe(false);
  });

  it('classifies the month plan id as a VIP product without assuming credit catalogs', () => {
    expect(isVipPlanId('month')).toBe(true);
    expect(paymentProductTypeForPlanId('month')).toBe('vip');
    expect(paymentProductTypeForPlanId('week')).toBeNull();
    expect(paymentProductTypeForPlanId('plan-entry')).toBeNull();
    expect(PaymentProductTypeSchema.parse('credits')).toBe('credits');
  });
});

describe('text pricing quote', () => {
  it('keeps the runtime original price for non-VIP text usage', () => {
    const quote = quoteTextModelUsage({
      original_credits: 15,
      is_vip: false,
      is_free_round: false,
      tier: 'light',
    });
    expect(quote).toMatchObject({
      ok: true,
      value: {
        original_credits: 15,
        discount_applied: false,
        discount_rate: null,
        discounted_exact: 15,
        payable_credits: 15,
        wallet_policy: 'main_then_bonus',
        requires_vip: false,
      },
    });
  });

  it('applies 95% VIP text discount and rounds to an integer', () => {
    const light = quoteTextModelUsage({
      original_credits: 15,
      is_vip: true,
      is_free_round: false,
      tier: 'light',
    });
    const standard = quoteTextModelUsage({
      original_credits: 30,
      is_vip: true,
      is_free_round: false,
      tier: 'standard',
    });
    const premium = quoteTextModelUsage({
      original_credits: 50,
      is_vip: true,
      is_free_round: false,
      tier: 'premium',
    });

    expect(light).toMatchObject({
      ok: true,
      value: {
        discount_applied: true,
        discount_rate: VIP_TEXT_DISCOUNT_RATE,
        payable_credits: 14,
        wallet_policy: 'main_then_bonus',
        requires_vip: false,
      },
    });
    expect(standard).toMatchObject({
      ok: true,
      value: {
        payable_credits: 29,
        wallet_policy: 'main_only',
        requires_vip: false,
      },
    });
    expect(premium).toMatchObject({
      ok: true,
      value: {
        payable_credits: 48,
        wallet_policy: 'main_only',
        requires_vip: false,
      },
    });
  });

  it('uses an explicit published discount and rejects rates outside (0, 1]', () => {
    expect(
      quoteTextModelUsage({
        original_credits: 50,
        is_vip: true,
        is_free_round: false,
        tier: 'premium',
        discount_rate: 0.5,
      })
    ).toMatchObject({ ok: true, value: { discount_rate: 0.5, payable_credits: 25 } });
    expect(
      quoteTextModelUsage({
        original_credits: 15,
        is_vip: true,
        is_free_round: false,
        tier: 'light',
        discount_rate: 1,
      })
    ).toMatchObject({ ok: true, value: { payable_credits: 15 } });
    for (const discountRate of [0, 1.01, -0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        quoteTextModelUsage({
          original_credits: 15,
          is_vip: true,
          is_free_round: false,
          tier: 'light',
          discount_rate: discountRate,
        })
      ).toMatchObject({ ok: false, code: 'INVALID_PRICE' });
    }
  });

  it('prefers a free round over VIP discount', () => {
    expect(
      quoteTextModelUsage({
        original_credits: 50,
        is_vip: true,
        is_free_round: true,
        tier: 'premium',
      })
    ).toMatchObject({
      ok: true,
      value: {
        original_credits: 50,
        discount_applied: false,
        payable_credits: 0,
        requires_vip: false,
        wallet_policy: 'main_only',
      },
    });
  });

  it('rounds 0.5 boundaries half-up and rejects illegal prices', () => {
    expect(roundHalfUpToInteger(0.5)).toBe(1);
    expect(roundHalfUpToInteger(1.5)).toBe(2);
    expect(roundHalfUpToInteger(2.5)).toBe(3);
    expect(roundHalfUpToInteger(13.2)).toBe(13);
    expect(
      quoteTextModelUsage({
        original_credits: -1,
        is_vip: true,
        is_free_round: false,
        tier: 'light',
      }).ok
    ).toBe(false);
    expect(
      quoteTextModelUsage({
        original_credits: 15.5,
        is_vip: false,
        is_free_round: false,
        tier: 'light',
      })
    ).toMatchObject({ ok: false, code: 'INVALID_PRICE' });
  });
});

describe('wallet policy and splits', () => {
  it('selects wallet policy by capability', () => {
    expect(resolveBillableCapabilityRules('text_light')).toMatchObject({
      wallet_policy: 'main_then_bonus',
      requires_vip: false,
    });
    expect(resolveBillableCapabilityRules('text_premium')).toMatchObject({
      wallet_policy: 'main_only',
      requires_vip: false,
    });
    expect(resolveBillableCapabilityRules('image_basic')).toMatchObject({
      wallet_policy: 'main_only',
      requires_vip: false,
      free_trial_feature: 'basic_image',
      free_trial_limit: FEATURE_FREE_TRIAL_LIMIT,
    });
    expect(resolveBillableCapabilityRules('voice')).toMatchObject({
      wallet_policy: 'main_only',
      requires_vip: false,
      free_trial_feature: 'voice',
    });
    expect(assertWalletPolicyForCapability('text_premium', 'main_then_bonus').ok).toBe(false);
    expect(assertWalletPolicyForCapability('text_light', 'main_then_bonus').ok).toBe(true);
  });

  it('requires main + bonus = total and rejects illegal splits', () => {
    expect(createWalletAmountSplit(10, 20)).toEqual({
      ok: true,
      value: { main_credits: 10, bonus_credits: 20, total_credits: 30 },
    });
    expect(createWalletAmountSplit(10, 20, 40)).toMatchObject({
      ok: false,
      code: 'INVALID_WALLET_SPLIT',
    });
    expect(
      WalletAmountSplitSchema.safeParse({ main_credits: 1, bonus_credits: 1, total_credits: 3 })
        .success
    ).toBe(false);
    expect(
      isConsistentWalletBalance({
        credits: 30,
        main_credits: 10,
        bonus_credits: 20,
        total_credits: 30,
      })
    ).toBe(true);
    expect(
      isConsistentWalletBalance({
        credits: 29,
        main_credits: 10,
        bonus_credits: 20,
        total_credits: 30,
      })
    ).toBe(false);
  });

  it('keeps legacy one-decimal wallet balances compatible without relaxing debit splits', () => {
    expect(createWalletBalanceSplit(1786, 13719.6, 15505.6)).toEqual({
      ok: true,
      value: { main_credits: 1786, bonus_credits: 13719.6, total_credits: 15505.6 },
    });
    expect(createWalletBalanceSplit(0.1, 0.2)).toMatchObject({
      ok: true,
      value: { total_credits: 0.3 },
    });
    expect(createWalletBalanceSplit(1, 0.01)).toMatchObject({
      ok: false,
      code: 'INVALID_WALLET_SPLIT',
    });
    expect(createWalletAmountSplit(1, 0.5)).toMatchObject({
      ok: false,
      code: 'INVALID_WALLET_SPLIT',
    });
    expect(
      isConsistentWalletBalance({
        credits: 15505.6,
        main_credits: 1786,
        bonus_credits: 13719.6,
        total_credits: 15505.6,
      })
    ).toBe(true);
  });

  it('allocates light-text combination debit bonus-first, atomically, and refunds the same split', () => {
    const combination = allocateWalletDebit({
      policy: 'main_then_bonus',
      amount: 13,
      main_credits: 10,
      bonus_credits: 20,
      debit_key: 'llm:msg-1',
    });
    expect(combination).toEqual({
      ok: true,
      value: {
        policy: 'main_then_bonus',
        debit_key: 'llm:msg-1',
        main_credits: 0,
        bonus_credits: 13,
        total_credits: 13,
      },
    });

    // 专项不够时，先扣光专项，再用通用补足。
    expect(
      allocateWalletDebit({
        policy: 'main_then_bonus',
        amount: 25,
        main_credits: 10,
        bonus_credits: 20,
        debit_key: 'llm:msg-1b',
      })
    ).toEqual({
      ok: true,
      value: {
        policy: 'main_then_bonus',
        debit_key: 'llm:msg-1b',
        main_credits: 5,
        bonus_credits: 20,
        total_credits: 25,
      },
    });

    expect(
      allocateWalletDebit({
        policy: 'main_then_bonus',
        amount: 13,
        main_credits: 10,
        bonus_credits: 2,
        debit_key: 'llm:msg-1',
      })
    ).toMatchObject({ ok: false, code: 'TOTAL_CREDITS_INSUFFICIENT' });

    expect(
      allocateWalletDebit({
        policy: 'main_only',
        amount: 26,
        main_credits: 10,
        bonus_credits: 100,
        debit_key: 'llm:msg-2',
      })
    ).toMatchObject({ ok: false, code: 'MAIN_CREDITS_INSUFFICIENT' });

    expect(
      allocateWalletDebit({
        policy: 'main_only',
        amount: 26,
        main_credits: 26,
        bonus_credits: 0,
        debit_key: 'llm:msg-2',
      })
    ).toMatchObject({
      ok: true,
      value: { main_credits: 26, bonus_credits: 0, total_credits: 26, policy: 'main_only' },
    });

    expect(
      allocateWalletRefund({
        original_debit: { main_credits: 0, bonus_credits: 13, total_credits: 13 },
        refund_key: 'refund:llm:msg-1',
        debit_key: 'llm:msg-1',
      })
    ).toEqual({
      ok: true,
      value: {
        refund_key: 'refund:llm:msg-1',
        debit_key: 'llm:msg-1',
        main_credits: 0,
        bonus_credits: 13,
        total_credits: 13,
      },
    });
  });
});

describe('media free-trial public semantics', () => {
  it('distinguishes reserved, consumed and released without implementing a state machine', () => {
    const quota = summarizeFeatureFreeTrialQuota({
      feature: 'voice',
      facts: [
        { ordinal: 1, status: 'consumed' },
        { ordinal: 2, status: 'reserved' },
        { ordinal: 3, status: 'released' },
      ],
    });
    expect(quota).toEqual({
      ok: true,
      quota: {
        feature: 'voice',
        free_trial_limit: 3,
        free_trials_used: 1,
        free_trials_reserved: 1,
        free_trials_remaining: 1,
        next_trial_ordinal: 3,
      },
    });
    if (quota.ok) expect(isFeatureFreeTrialExhausted(quota.quota)).toBe(false);
  });

  it('keeps historical occupancy when the published limit moves between 0, 3 and 20', () => {
    const facts = [
      { ordinal: 1, status: 'consumed' as const },
      { ordinal: 2, status: 'consumed' as const },
      { ordinal: 3, status: 'consumed' as const },
    ];
    expect(summarizeFeatureFreeTrialQuota({ feature: 'voice', facts, limit: 0 })).toMatchObject({
      ok: true,
      quota: {
        free_trial_limit: 0,
        free_trials_used: 3,
        free_trials_remaining: 0,
        next_trial_ordinal: null,
      },
    });
    expect(summarizeFeatureFreeTrialQuota({ feature: 'voice', facts, limit: 3 })).toMatchObject({
      ok: true,
      quota: { free_trial_limit: 3, free_trials_remaining: 0, next_trial_ordinal: null },
    });
    expect(
      summarizeFeatureFreeTrialQuota({ feature: 'basic_image', facts, limit: 20 })
    ).toMatchObject({
      ok: true,
      quota: { free_trial_limit: 20, free_trials_remaining: 17, next_trial_ordinal: 4 },
    });
    expect(summarizeFeatureFreeTrialQuota({ feature: 'voice', facts, limit: 21 })).toMatchObject({
      ok: false,
      code: 'FEATURE_FREE_TRIAL_INVALID_STATE',
    });
    expect(
      summarizeFeatureFreeTrialQuota({
        feature: 'voice',
        facts: [{ ordinal: 21, status: 'consumed' }],
        limit: 20,
      })
    ).toMatchObject({ ok: false, code: 'FEATURE_FREE_TRIAL_INVALID_STATE' });
  });

  it('marks an exhausted basic image quota and exposes shared error codes', () => {
    const exhausted = summarizeFeatureFreeTrialQuota({
      feature: 'basic_image',
      facts: [
        { ordinal: 1, status: 'consumed' },
        { ordinal: 2, status: 'consumed' },
        { ordinal: 3, status: 'reserved' },
      ],
    });
    expect(exhausted).toMatchObject({
      ok: true,
      quota: {
        free_trials_used: 2,
        free_trials_reserved: 1,
        free_trials_remaining: 0,
        next_trial_ordinal: null,
      },
    });
    if (exhausted.ok) expect(isFeatureFreeTrialExhausted(exhausted.quota)).toBe(true);
    expect(BillingGatingErrorCodeSchema.parse('VIP_REQUIRED')).toBe('VIP_REQUIRED');
    expect(
      summarizeFeatureFreeTrialQuota({
        feature: 'voice',
        facts: [
          { ordinal: 1, status: 'reserved' },
          { ordinal: 1, status: 'consumed' },
        ],
      })
    ).toMatchObject({ ok: false, code: 'FEATURE_FREE_TRIAL_CONFLICT' });
  });

  it('keeps a published zero and falls back when the limit is outside 0..20', () => {
    expect(resolveFeatureFreeTrialLimit(0)).toBe(0);
    expect(resolveFeatureFreeTrialLimit(20)).toBe(20);
    expect(resolveFeatureFreeTrialLimit(21)).toBe(3);
    expect(resolveFeatureFreeTrialLimit('3')).toBe(3);
  });

  it('summarizes quota against the configured media free-trial limit', () => {
    const quota = summarizeFeatureFreeTrialQuota({
      feature: 'basic_image',
      limit: 5,
      facts: [
        { ordinal: 1, status: 'consumed' },
        { ordinal: 3, status: 'reserved' },
        { ordinal: 6, status: 'consumed' },
      ],
    });

    expect(quota).toEqual({
      ok: true,
      quota: {
        feature: 'basic_image',
        free_trial_limit: 5,
        free_trials_used: 1,
        free_trials_reserved: 1,
        free_trials_remaining: 3,
        next_trial_ordinal: 2,
      },
    });
  });
});

describe('additive compatibility for existing DTOs', () => {
  it('keeps legacy payment, wallet, catalog and notification shapes assignable', () => {
    const plans: GetPaymentPlansData = {
      plans: [
        {
          id: 'plan-entry',
          price_cents: 600,
          original_price_cents: null,
          credits_amount: 600,
          bonus_credits: 0,
          variant: 'entry',
          badge_text: null,
          sub_copy: '初次邂逅',
          highlight_text: null,
        },
      ],
      insufficient_credits_notice: '余额不足',
    };
    const spending: WalletSpendingRecord = {
      id: 'sp-1',
      model_id: 'flash',
      model_display_name: '轻量',
      charged_amount: 15,
      status: 'charged',
      finish_reason: 'stop',
      reply_outcome: 'complete',
      status_label: '已扣费',
      created_at: '2026-09-01T00:00:00.000Z',
    };
    const checkin: PostDailyCheckinData = {
      wallet: {
        credits: 30,
        main_credits: 10,
        bonus_credits: 20,
        total_credits: 30,
        first_paid_at: null,
        last_paid_at: null,
        total_paid_amount: '0.00',
      },
      checkin: {
        claimed_at: '2026-09-21T00:00:00.000Z',
        next_claim_at: '2026-09-22T00:00:00.000Z',
        reward_credits: 40,
      },
    };
    const notification: NotificationItem = {
      id: 'n1',
      scope: 'official',
      category: 'system',
      title: '公告',
      body: '正文',
      published_at: '2026-09-01T00:00:00.000Z',
      created_at: '2026-09-01T00:00:00.000Z',
      is_read: false,
    };

    expect(legacyPaymentOrder.product_type).toBeUndefined();
    expect(plans.vip_plans).toBeUndefined();
    expect(spending.main_delta).toBeUndefined();
    expect(checkin.checkin.base_reward_credits).toBeUndefined();
    expect(notification.kind).toBeUndefined();
    expect(
      PublicModelCatalogSchema.parse({
        default_model_id: 'flash',
        tiers: [
          {
            key: 'light',
            label: '轻量',
            color: '#ffffff',
            cost_hint: '低消耗',
            sort_order: 0,
            models: [
              { id: 'flash', display_name: 'Flash', tagline: '快', is_free: true, sort_order: 0 },
            ],
          },
        ],
      }).tiers[0]
    ).not.toHaveProperty('requires_vip');
    expect(
      GetModelCatalogDataSchema.parse({
        catalog: {
          default_model_id: 'flash',
          tiers: [
            {
              key: 'light',
              label: '轻量',
              color: '#ffffff',
              cost_hint: '低消耗',
              sort_order: 0,
              models: [
                { id: 'flash', display_name: 'Flash', tagline: '快', is_free: true, sort_order: 0 },
              ],
            },
          ],
        },
        selected_model_id: 'flash',
        selected_openrouter_model_id: 'google/gemini-flash',
        catalog_version: 1,
      })
    ).not.toHaveProperty('vip_status');
  });
});

describe('vip expiry reminder copy', () => {
  it('keeps the action path; titles and bodies are composed by the backend at send time', async () => {
    const { VIP_EXPIRY_REMINDER_ACTION_PATH, VipReminderMetadataWindowSchema } =
      await import('../index.js');
    expect(VIP_EXPIRY_REMINDER_ACTION_PATH).toBe('/vip');
    // 历史通知里的 expiring_soon 仍能读
    expect(VipReminderMetadataWindowSchema.options).toEqual([
      'expiring_soon',
      'renewal_open',
      'expires_today',
    ]);
  });
});
