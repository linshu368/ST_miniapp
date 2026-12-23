import { describe, expect, it } from 'vitest';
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
