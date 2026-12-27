import { describe, expect, it } from 'vitest';

import { collapsedPaymentTypes, orderedPaymentTypes, resolveEffectivePaymentType } from './payment';

describe('collapsedPaymentTypes', () => {
  it('支付宝可用时收起微信', () => {
    expect(collapsedPaymentTypes(['alipay', 'wxpay'], 'alipay')).toEqual(['alipay']);
  });

  it('支付宝关闭时微信直接露出', () => {
    expect(collapsedPaymentTypes(['wxpay'], 'wxpay')).toEqual(['wxpay']);
  });

  it('运营把默认渠道设为微信时不收起', () => {
    expect(collapsedPaymentTypes(['wxpay', 'alipay'], 'wxpay')).toEqual(['wxpay', 'alipay']);
  });
});

describe('orderedPaymentTypes', () => {
  it('配置微信优先且双渠道启用时把微信排在第一位', () => {
    expect(
      orderedPaymentTypes({
        alipay_enabled: true,
        wxpay_enabled: true,
        default_payment_type: 'wxpay',
      })
    ).toEqual(['wxpay', 'alipay']);
  });

  it('配置支付宝优先且双渠道启用时把支付宝排在第一位', () => {
    expect(
      orderedPaymentTypes({
        alipay_enabled: true,
        wxpay_enabled: true,
        default_payment_type: 'alipay',
      })
    ).toEqual(['alipay', 'wxpay']);
  });

  it('未加载或全关时返回空数组', () => {
    expect(orderedPaymentTypes(undefined)).toEqual([]);
    expect(
      orderedPaymentTypes({
        alipay_enabled: false,
        wxpay_enabled: false,
        default_payment_type: 'wxpay',
      })
    ).toEqual([]);
  });
});

describe('resolveEffectivePaymentType', () => {
  it('用户未手选时配置到达后立即选中运营默认渠道（微信优先）', () => {
    expect(
      resolveEffectivePaymentType({
        selectedType: null,
        paymentTypes: ['wxpay', 'alipay'],
        defaultPaymentType: 'wxpay',
        loaded: true,
      })
    ).toBe('wxpay');
  });

  it('用户手动切换或 URL 指定渠道且渠道启用时保持所选', () => {
    expect(
      resolveEffectivePaymentType({
        selectedType: 'alipay',
        paymentTypes: ['wxpay', 'alipay'],
        defaultPaymentType: 'wxpay',
        loaded: true,
      })
    ).toBe('alipay');
  });

  it('已选渠道被关闭时自动回退到可用默认渠道', () => {
    expect(
      resolveEffectivePaymentType({
        selectedType: 'alipay',
        paymentTypes: ['wxpay'],
        defaultPaymentType: 'wxpay',
        loaded: true,
      })
    ).toBe('wxpay');
  });
});
