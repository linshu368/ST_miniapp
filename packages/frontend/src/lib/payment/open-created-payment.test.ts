import { describe, expect, it } from 'vitest';
import { parseAndroidPaymentReturn } from './capacitor-host';
import { withOpenTimestamp } from './open-created-payment';

describe('withOpenTimestamp', () => {
  const now = 1_798_000_000_000;

  it('appends ot only to our own bridge page', () => {
    expect(withOpenTimestamp('https://api.stmini.new.tg/api/payment/bridge?t=t1_abc', now)).toBe(
      `https://api.stmini.new.tg/api/payment/bridge?t=t1_abc&ot=${now}`
    );
    expect(withOpenTimestamp('https://api.stmini.new.tg/api/payment/bridge/t1_abc', now)).toBe(
      `https://api.stmini.new.tg/api/payment/bridge/t1_abc?ot=${now}`
    );
  });

  it('leaves third-party, non-https and malformed urls untouched', () => {
    const upstream = 'https://payment.kyren.io/epay/redirect/abc?sign=xyz';
    expect(withOpenTimestamp(upstream, now)).toBe(upstream);
    expect(withOpenTimestamp('http://api.stmini.new.tg/api/payment/bridge?t=x', now)).toBe(
      'http://api.stmini.new.tg/api/payment/bridge?t=x'
    );
    expect(withOpenTimestamp('not a url', now)).toBe('not a url');
  });
});

describe('parseAndroidPaymentReturn', () => {
  it('parses custom scheme mijing://payment-return URLs', () => {
    expect(parseAndroidPaymentReturn('mijing://payment-return?order_id=EP123456')).toEqual({
      orderId: 'EP123456',
      targetPath: '/profile/recharge/EP123456?payment=returned',
    });
    expect(parseAndroidPaymentReturn('mijing://payment-return?out_trade_no=EP654321')).toEqual({
      orderId: 'EP654321',
      targetPath: '/profile/recharge/EP654321?payment=returned',
    });
    expect(parseAndroidPaymentReturn('mijing://payment-return')).toEqual({
      orderId: null,
      targetPath: '/profile/orders?payment=returned',
    });
  });

  it('parses Android App Links https return URLs and rejects untrusted hosts or unrelated paths', () => {
    expect(
      parseAndroidPaymentReturn(
        'https://api.themijing.com/api/payment/return/android?order_id=EP999'
      )
    ).toEqual({
      orderId: 'EP999',
      targetPath: '/profile/recharge/EP999?payment=returned',
    });
    expect(
      parseAndroidPaymentReturn(
        'https://api.themijing.com/api/payment/return/android?out_trade_no=EP888'
      )
    ).toEqual({
      orderId: 'EP888',
      targetPath: '/profile/recharge/EP888?payment=returned',
    });
    expect(
      parseAndroidPaymentReturn('https://evil.example/api/payment/return/android?order_id=EP999')
    ).toBeNull();
    expect(
      parseAndroidPaymentReturn('https://api.themijing.com/api/payment/return/web')
    ).toBeNull();
    expect(parseAndroidPaymentReturn('mijing://auth-return?status=ok')).toBeNull();
  });
});
