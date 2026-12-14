import { describe, expect, it } from 'vitest';
import { renderPaymentQrSvg } from './payment-bridge-qr.js';

describe('renderPaymentQrSvg', () => {
  it('renders an inline SVG for a payment URL', () => {
    const svg = renderPaymentQrSvg(
      'https://openapi.alipay.com/gateway.do?app_id=2021&method=alipay.trade.wap.pay'
    );
    expect(svg).toContain('<svg');
    expect(svg).toContain('支付二维码');
    expect(svg).toContain('fill="#000000"');
  });

  it('rejects empty or oversized payloads', () => {
    expect(renderPaymentQrSvg('')).toBeNull();
    expect(renderPaymentQrSvg('x'.repeat(3_000))).toBeNull();
  });
});
