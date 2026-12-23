import { describe, expect, it } from 'vitest';
import { EpayNotificationSchema, EpayQueryResponseSchema } from '../api/payment.js';
import { PaymentClientTelemetryRequestSchema } from '../api/payment-telemetry.js';
import { sanitizeTelemetry } from '../telemetry/sanitize.js';

describe('epay contracts and telemetry', () => {
  const notification = {
    pid: '1001',
    trade_no: '202611091234',
    out_trade_no: 'EP' + 'a'.repeat(30),
    type: 'wxpay',
    name: 'fixture',
    money: '6.000',
    trade_status: 'TRADE_SUCCESS',
    sign: 'a'.repeat(32),
    sign_type: 'MD5',
  };

  it('keeps signed extension fields and enforces the separate provider namespace', () => {
    expect(EpayNotificationSchema.parse({ ...notification, extension: '0' }).extension).toBe('0');
    expect(
      EpayNotificationSchema.safeParse({ ...notification, out_trade_no: 'MA_legacy' }).success
    ).toBe(false);
    expect(
      EpayNotificationSchema.safeParse({ ...notification, trade_status: 'SUCCESS' }).success
    ).toBe(false);
    expect(EpayNotificationSchema.safeParse(notification).success).toBe(true);
    expect(EpayNotificationSchema.safeParse({ ...notification, param: '' }).success).toBe(true);
    expect(EpayNotificationSchema.parse({ ...notification, param: 'legacy-env' }).param).toBe(
      'legacy-env'
    );
  });
  it('accepts only explicit paid/unpaid query statuses and string amounts', () => {
    const result = { ...notification, pid: 1001, code: 1, status: 1 };
    expect(EpayQueryResponseSchema.safeParse(result).success).toBe(true);
    expect(EpayQueryResponseSchema.safeParse({ ...result, status: '1' }).success).toBe(false);
    expect(EpayQueryResponseSchema.safeParse({ ...result, money: 6 }).success).toBe(false);
  });
  it.each([undefined, null, '1001', 1001, 'merch_UWPdOv6LoftIFmOl'])(
    'accepts optional query pid %j only for queries',
    (pid) => {
      const response = { ...notification, pid, code: 1, status: 1, param: null, buyer: null };
      if (pid === undefined) delete response.pid;
      expect(EpayQueryResponseSchema.safeParse(response).success).toBe(true);
      if (pid == null) expect(EpayNotificationSchema.safeParse(response).success).toBe(false);
    }
  );
  it.each(['', 'bad pid', 'merch/1', 'a'.repeat(65), -1, 1.5, {}, true])(
    'rejects malformed query pid %j',
    (pid) => {
      expect(
        EpayQueryResponseSchema.safeParse({ ...notification, pid, code: 1, status: 1 }).success
      ).toBe(false);
    }
  );
  it('scrubs credentials and payment callbacks from errors, breadcrumbs and span attributes', () => {
    const result = sanitizeTelemetry({
      request: {
        url: 'https://provider.example/api/epay/api.php?act=order&key=fixture-secret&pid=1001',
      },
      spans: [
        {
          description: 'GET https://provider.example/api/epay/api.php?key=fixture-secret&act=order',
          data: {
            'url.full':
              'https://backend.example/api/payment/notify/ttzf?sign=fixture-sign&name=private-name',
          },
        },
      ],
      breadcrumb: { url: '/api/payment/return?buyer=private-buyer&sign=fixture-sign' },
      data: {
        appKey: 'fixture-secret',
        sign: 'fixture-sign',
        clientip: '203.0.113.10',
        buyer: 'private-buyer',
      },
      body: 'key=fixture-secret&sign=fixture-sign&clientip=203.0.113.10',
    });
    const text = JSON.stringify(result);
    for (const secret of [
      'fixture-secret',
      'fixture-sign',
      'private-name',
      'private-buyer',
      '203.0.113.10',
    ])
      expect(text).not.toContain(secret);
    expect(text).toContain('[Filtered]');
  });

  it('validates bridge client telemetry payloads strictly without arbitrary keys', () => {
    const valid = {
      t: 't1_' + 'A'.repeat(40),
      stage: 'bridge_to_cashier',
      duration_ms: 480,
      outcome: 'succeeded',
      launch_mode: 'wap',
    };
    expect(PaymentClientTelemetryRequestSchema.safeParse(valid).success).toBe(true);
    expect(
      PaymentClientTelemetryRequestSchema.safeParse({ ...valid, extra_pii: 'bad' }).success
    ).toBe(false);
    expect(
      PaymentClientTelemetryRequestSchema.safeParse({ ...valid, stage: 'order_create' }).success
    ).toBe(false);
    expect(
      PaymentClientTelemetryRequestSchema.safeParse({ ...valid, duration_ms: 9_999_999 }).success
    ).toBe(false);
  });

  it('accepts page load timing only with known bounded fields', () => {
    const load = {
      t: 'r1_' + 'A'.repeat(60),
      stage: 'return_load',
      duration_ms: 320,
      outcome: 'succeeded',
      launch_mode: 'return_tg',
      timing: { dns_ms: 12, connect_ms: 80, ttfb_ms: 140, ready_ms: 320 },
    };
    expect(PaymentClientTelemetryRequestSchema.safeParse(load).success).toBe(true);
    expect(
      PaymentClientTelemetryRequestSchema.safeParse({
        ...load,
        stage: 'bridge_load',
        timing: { open_gap_ms: 7_400, ready_ms: 900 },
      }).success
    ).toBe(true);
    expect(
      PaymentClientTelemetryRequestSchema.safeParse({ ...load, timing: { dns_ms: -1 } }).success
    ).toBe(false);
    expect(
      PaymentClientTelemetryRequestSchema.safeParse({ ...load, timing: { user_agent: 'x' } })
        .success
    ).toBe(false);
  });
});
