import { describe, expect, it } from 'vitest';
import type { PaymentOrder } from '@miniapp/shared';

import {
  countRecentUnpaidOrders,
  findReusablePendingOrder,
  hasRecentCompletedOrder,
  otherPaymentType,
  shouldSuggestSupport,
} from './retry-policy';

const NOW = Date.parse('2026-12-22T10:00:00.000Z');
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

function order(overrides: Partial<PaymentOrder>): PaymentOrder {
  return {
    id: 'EP1',
    status: 'pending',
    payment_type: 'alipay',
    amount_cents: 5888,
    credits_amount: 0,
    bonus_credits: 0,
    created_at: minutesAgo(3),
    expires_at: new Date(NOW + 12 * 60_000).toISOString(),
    paid_at: null,
    provider_transaction_id: null,
    settled_by: null,
    product_type: 'vip',
    product_id: 'month',
    ...overrides,
  };
}

const target = {
  productType: 'vip' as const,
  productId: 'month',
  paymentType: 'alipay' as const,
  now: NOW,
  hasStoredUrl: () => true,
};

describe('findReusablePendingOrder', () => {
  it('returns the newest matching pending order', () => {
    const older = order({ id: 'EP_old', created_at: minutesAgo(10) });
    const newer = order({ id: 'EP_new', created_at: minutesAgo(2) });
    expect(findReusablePendingOrder([older, newer], target)?.id).toBe('EP_new');
  });

  it('skips other product, channel, or non-pending orders', () => {
    const orders = [
      order({ id: 'a', product_id: 'plan-entry', product_type: 'credits' }),
      order({ id: 'b', payment_type: 'wxpay' }),
      order({ id: 'c', status: 'expired' }),
    ];
    expect(findReusablePendingOrder(orders, target)).toBeNull();
  });

  it('treats legacy orders without product_type as credits', () => {
    const legacy = order({ product_type: undefined, product_id: 'plan-entry' });
    expect(
      findReusablePendingOrder([legacy], {
        ...target,
        productType: 'credits',
        productId: 'plan-entry',
      })?.id
    ).toBe('EP1');
  });

  it('skips orders close to expiry or older than the reuse window', () => {
    const nearExpiry = order({ expires_at: new Date(NOW + 60_000).toISOString() });
    const tooOld = order({ created_at: minutesAgo(16) });
    expect(findReusablePendingOrder([nearExpiry, tooOld], target)).toBeNull();
  });

  it('requires a stored pay url on this device', () => {
    expect(
      findReusablePendingOrder([order({})], { ...target, hasStoredUrl: () => false })
    ).toBeNull();
  });

  it('handles missing data', () => {
    expect(findReusablePendingOrder(undefined, target)).toBeNull();
  });
});

describe('countRecentUnpaidOrders', () => {
  it('counts unpaid orders until the latest completed one', () => {
    const orders = [
      order({ id: '1', status: 'expired', created_at: minutesAgo(1) }),
      order({ id: '2', status: 'pending', created_at: minutesAgo(5) }),
      order({ id: '3', status: 'completed', created_at: minutesAgo(8) }),
      order({ id: '4', status: 'expired', created_at: minutesAgo(9) }),
    ];
    expect(countRecentUnpaidOrders(orders, NOW)).toBe(2);
    expect(shouldSuggestSupport(orders, NOW)).toBe(true);
  });

  it('ignores orders outside the 30 minute window', () => {
    const orders = [
      order({ id: '1', status: 'failed', created_at: minutesAgo(2) }),
      order({ id: '2', status: 'expired', created_at: minutesAgo(40) }),
    ];
    expect(countRecentUnpaidOrders(orders, NOW)).toBe(1);
    expect(shouldSuggestSupport(orders, NOW)).toBe(false);
  });

  it('counts superseded retry attempts so repeated stuck retries escalate guidance', () => {
    const orders = [
      order({ id: '3', status: 'pending', payment_type: 'wxpay', created_at: minutesAgo(1) }),
      order({ id: '2', status: 'superseded', payment_type: 'wxpay', created_at: minutesAgo(2) }),
      order({ id: '1', status: 'creating', payment_type: 'wxpay', created_at: minutesAgo(3) }),
    ];
    expect(countRecentUnpaidOrders(orders, NOW)).toBe(2);
    expect(shouldSuggestSupport(orders, NOW)).toBe(true);
  });

  it('does not suggest support right after a successful payment', () => {
    const orders = [order({ status: 'completed', created_at: minutesAgo(1) })];
    expect(shouldSuggestSupport(orders, NOW)).toBe(false);
  });
});

describe('otherPaymentType', () => {
  it('swaps channels', () => {
    expect(otherPaymentType('alipay')).toBe('wxpay');
    expect(otherPaymentType('wxpay')).toBe('alipay');
  });
});

describe('hasRecentCompletedOrder', () => {
  it('returns true only when recent orders include a completed order', () => {
    expect(hasRecentCompletedOrder(undefined)).toBe(false);
    expect(hasRecentCompletedOrder([order({ status: 'expired' })])).toBe(false);
    expect(
      hasRecentCompletedOrder([order({ status: 'expired' }), order({ status: 'completed' })])
    ).toBe(true);
  });
});
