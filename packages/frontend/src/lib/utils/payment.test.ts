import { describe, expect, it } from 'vitest';

import { collapsedPaymentTypes } from './payment';

describe('collapsedPaymentTypes', () => {
  it('支付宝可用时收起微信', () => {
    expect(collapsedPaymentTypes(['alipay', 'wxpay'], 'alipay')).toEqual(['alipay']);
  });

  it('支付宝关闭时微信直接露出', () => {
    expect(collapsedPaymentTypes(['wxpay'], 'wxpay')).toEqual(['wxpay']);
  });

  it('运营把默认渠道设为微信时不收起', () => {
    expect(collapsedPaymentTypes(['alipay', 'wxpay'], 'wxpay')).toEqual(['alipay', 'wxpay']);
  });
});
