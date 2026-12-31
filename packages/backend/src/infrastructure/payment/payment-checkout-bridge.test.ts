import { describe, expect, it, vi } from 'vitest';
import {
  PaymentBridgeStore,
  PaymentCheckoutBridge,
  parseAlipayBridgeHtml,
  parseWechatCheckmwebUrl,
  parseWechatDeeplink,
  resolveBridgeBaseUrl,
} from './payment-checkout-bridge.js';
import { buildWechatAndroidIntentUrl } from './payment-checkout-bridge-parser.js';
import {
  renderBridgeExpiredPage,
  renderPaymentBridgePage,
} from '../../routes/payment-bridge-page.js';

const ALIPAY_SAMPLE_HTML = `<!DOCTYPE html><html><body><script>
var payInfoStr='{\\"action\\":\\"https://api-sea-global.alipayplus.com/gateway.do?_input_charset=UTF-8\\",\\"method\\":\\"post\\",\\"_input_charset\\":\\"UTF-8\\",\\"partner\\":\\"2088531875065060\\",\\"out_trade_no\\":\\"202612140001\\",\\"total_fee\\":\\"18.41\\",\\"sign\\":\\"abc123\\",\\"sign_type\\":\\"MD5\\"}';
</script></body></html>`;

const WECHAT_SAMPLE_HTML = `<!DOCTYPE html><html><body><script>
var paymentUrl='https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=wx123456\\u0026ct=1797229445\\u0026sign=sig123\\u0026package=12345';
</script></body></html>`;

const CHECKMWEB_SUCCESS_HTML = `<!DOCTYPE html><html><body><script>
var url="weixin://wap/pay?prepayid%3Dwx123456&package=12345&noncestr=1797229445&sign=BgAA123";
top.location.href=url;
</script></body></html>`;

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

describe('payment-checkout-bridge parsers', () => {
  it('parses Alipay payInfoStr and allows trusted official action hosts', () => {
    const parsed = parseAlipayBridgeHtml(ALIPAY_SAMPLE_HTML);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.action).toBe(
      'https://api-sea-global.alipayplus.com/gateway.do?_input_charset=UTF-8'
    );
    expect(parsed.method).toBe('POST');
    expect(parsed.fields.partner).toBe('2088531875065060');
    expect(parsed.fields.sign).toBe('abc123');
  });

  it('rejects untrusted Alipay action domains', () => {
    const evilHtml = `var payInfoStr='{\\"action\\":\\"https://evil.example/pay\\",\\"method\\":\\"post\\",\\"sign\\":\\"x\\"}';`;
    const parsed = parseAlipayBridgeHtml(evilHtml);
    expect(parsed).toEqual({ ok: false, reason: 'alipay_action_not_allowed' });
  });

  it('parses WeChat checkmweb URL and deeplink', () => {
    expect(parseWechatCheckmwebUrl(WECHAT_SAMPLE_HTML)).toBe(
      'https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=wx123456&ct=1797229445&sign=sig123&package=12345'
    );
    expect(parseWechatDeeplink(CHECKMWEB_SUCCESS_HTML)).toBe(
      'weixin://wap/pay?prepayid%3Dwx123456&package=12345&noncestr=1797229445&sign=BgAA123'
    );
  });

  it('derives bridge base URL from notifyUrl first, then returnUrl when explicit baseUrl is empty', () => {
    expect(
      resolveBridgeBaseUrl(
        '',
        'https://api.stmini.new.tg/api/payment/notify/ttzf',
        'https://stmini.new.tg/profile/orders'
      )
    ).toBe('https://api.stmini.new.tg/api/payment/bridge');
    expect(resolveBridgeBaseUrl('', '', 'https://api.example.com/api/payment/return')).toBe(
      'https://api.example.com/api/payment/bridge'
    );
    expect(
      resolveBridgeBaseUrl('https://stmini.new.tg/pay-bridge/', 'https://api.example.com/n')
    ).toBe('https://stmini.new.tg/pay-bridge');
  });
});

describe('PaymentCheckoutBridge', () => {
  it('wraps Alipay redirect page into bridge URL with alipays:// deeplink on 302', async () => {
    const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(ALIPAY_SAMPLE_HTML));
    const fetchAlipay = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: {
          location: 'https://openapi.alipay.com/gateway.do?app_id=2021&method=alipay.trade.wap.pay',
        },
      })
    );
    const bridge = new PaymentCheckoutBridge({
      enabled: true,
      baseUrl: 'https://stmini.new.tg/pay-bridge',
      returnUrl: 'https://api.example.com/api/payment/return',
      epayBaseUrl: 'https://ttzf8.com/api',
      upstreamHosts: ['payment.kyren.io'],
      fetchUpstream,
      fetchAlipay,
    });

    const result = await bridge.wrapPaymentUrl({
      orderId: 'EP' + 'a'.repeat(30),
      paymentType: 'alipay',
      payUrl: 'https://payment.kyren.io/epay/redirect/order_123',
      amountCents: 1580,
    });

    expect(result.bridged).toBe(true);
    if (!result.bridged) return;
    expect(result.targetHost).toBe('openapi.alipay.com');
    expect(result.url).toMatch(/^https:\/\/stmini\.new\.tg\/pay-bridge\?t=[A-Za-z0-9_-]{32,1024}$/);
    const token = new URL(result.url).searchParams.get('t')!;
    const payload = bridge.getPayload(token);
    expect(payload?.kind).toBe('alipay_form');
    if (payload?.kind !== 'alipay_form') return;
    expect(payload.appDeeplink).toBe(
      `alipays://platformapi/startapp?appId=20000067&url=${encodeURIComponent(
        'https://openapi.alipay.com/gateway.do?app_id=2021&method=alipay.trade.wap.pay'
      )}`
    );
    expect(payload.appIntentUrl).toBe(
      `intent://platformapi/startapp?appId=20000067&url=${encodeURIComponent(
        'https://openapi.alipay.com/gateway.do?app_id=2021&method=alipay.trade.wap.pay'
      )}#Intent;scheme=alipays;package=com.eg.android.AlipayGphone;S.browser_fallback_url=${encodeURIComponent(
        'https://openapi.alipay.com/gateway.do?app_id=2021&method=alipay.trade.wap.pay'
      )};end`
    );
    const html = renderPaymentBridgePage(payload, {
      scanUrl: payload.wapPayUrl ?? 'https://api.example/api/payment/bridge?t=demo',
    });
    expect(html).toContain('alipays://platformapi/startapp?appId=20000067');
    expect(html).toContain('<link rel="preconnect" href="https://openapi.alipay.com" crossorigin>');
    expect(html).not.toContain('googletagmanager.com');
    expect(html).toContain('¥15.80');
    // PC 扫码必须是真实二维码 SVG，不能再嵌手机 WAP iframe。
    expect(html).toContain('<svg');
    expect(html).toContain('"hasQr":true');
    expect(html).not.toContain('alipay-iframe');
    expect(html).toContain('不再把手机 WAP 页塞进 iframe');
  });

  it('keeps Alipay form bridge when secondary POST does not return 302', async () => {
    const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(ALIPAY_SAMPLE_HTML));
    const fetchAlipay = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse('<html>ok</html>', 200));
    const bridge = new PaymentCheckoutBridge({
      enabled: true,
      baseUrl: 'https://stmini.new.tg/pay-bridge',
      returnUrl: 'https://api.example.com/api/payment/return',
      epayBaseUrl: 'https://ttzf8.com/api',
      upstreamHosts: ['payment.kyren.io'],
      fetchUpstream,
      fetchAlipay,
    });

    const result = await bridge.wrapPaymentUrl({
      orderId: 'EP' + 'f'.repeat(30),
      paymentType: 'alipay',
      payUrl: 'https://payment.kyren.io/epay/redirect/order_124',
      amountCents: 1580,
    });

    expect(result.bridged).toBe(true);
    if (!result.bridged) return;
    expect(result.targetHost).toBe('api-sea-global.alipayplus.com');
    const token = new URL(result.url).searchParams.get('t')!;
    const payload = bridge.getPayload(token);
    expect(payload?.kind).toBe('alipay_form');
    if (payload?.kind !== 'alipay_form') return;
    expect(payload.appDeeplink).toBeUndefined();
  });

  it('wraps WeChat H5 page via checkmweb with redirect_url override and automatic fallback', async () => {
    const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(WECHAT_SAMPLE_HTML));
    const fetchWechat = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(htmlResponse('<html>商家参数格式有误</html>'))
      .mockResolvedValueOnce(htmlResponse(CHECKMWEB_SUCCESS_HTML));
    const bridge = new PaymentCheckoutBridge({
      enabled: true,
      baseUrl: 'https://stmini.new.tg/pay-bridge',
      returnUrl: 'https://api.example.com/api/payment/return',
      webReturnUrl: 'https://api.example.com/api/payment/return/web',
      epayBaseUrl: 'https://ttzf8.com/api',
      upstreamHosts: ['payment.kyren.io'],
      fetchUpstream,
      fetchWechat,
    });

    const result = await bridge.wrapPaymentUrl({
      orderId: 'EP' + 'b'.repeat(30),
      paymentType: 'wxpay',
      payUrl: 'https://payment.kyren.io/epay/redirect/order_456/wechat-h5',
      amountCents: 1580,
      returnSurface: 'web',
    });

    expect(result.bridged).toBe(true);
    expect(fetchWechat).toHaveBeenCalledTimes(2);
    const [firstUrl, firstInit] = fetchWechat.mock.calls[0]!;
    const [secondUrl, secondInit] = fetchWechat.mock.calls[1]!;
    expect(String(firstUrl)).toContain('redirect_url=');
    expect(decodeURIComponent(String(firstUrl))).toContain(
      `https://api.example.com/api/payment/return/web?order_id=EP${'b'.repeat(30)}`
    );
    expect(String(secondUrl)).not.toContain('redirect_url=');
    expect((firstInit?.headers as Record<string, string>).Referer).toBe(
      'https://payment.kyren.io/'
    );
    expect((secondInit?.headers as Record<string, string>).Referer).toBe(
      'https://payment.kyren.io/'
    );

    if (!result.bridged) return;
    const token = new URL(result.url).searchParams.get('t')!;
    const payload = bridge.getPayload(token);
    expect(payload?.kind).toBe('wechat_deeplink');
    const html = renderPaymentBridgePage(payload!);
    expect(html).toContain('weixin://wap/pay?prepayid%3Dwx123456');
    expect(html).toContain('[hidden]{display:none !important}');
  });

  it('sets Android App Links return URL as WeChat redirect_url so WeChat never falls back to upstream Referer', async () => {
    const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(WECHAT_SAMPLE_HTML));
    const fetchWechat = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(htmlResponse(CHECKMWEB_SUCCESS_HTML));
    const bridge = new PaymentCheckoutBridge({
      enabled: true,
      baseUrl: 'https://stmini.new.tg/pay-bridge',
      returnUrl: 'https://api.example.com/api/payment/return',
      androidReturnUrl: 'https://api.example.com/api/payment/return/android',
      epayBaseUrl: 'https://ttzf8.com/api',
      upstreamHosts: ['payment.kyren.io'],
      fetchUpstream,
      fetchWechat,
    });

    const result = await bridge.wrapPaymentUrl({
      orderId: 'EP' + 'a'.repeat(30),
      paymentType: 'wxpay',
      payUrl: 'https://payment.kyren.io/epay/redirect/order_android_wx/wechat-h5',
      amountCents: 1580,
      returnSurface: 'android',
    });

    expect(result.bridged).toBe(true);
    expect(fetchWechat).toHaveBeenCalledTimes(1);
    const [firstUrl] = fetchWechat.mock.calls[0]!;
    expect(decodeURIComponent(String(firstUrl))).toContain(
      `redirect_url=https://api.example.com/api/payment/return/android?order_id=EP${'a'.repeat(30)}`
    );
    expect(decodeURIComponent(String(firstUrl))).not.toContain('external=1');
  });

  it('falls back safely when WeChat checkmweb returns no deeplink or host is not allowed', async () => {
    const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(WECHAT_SAMPLE_HTML));
    const fetchWechat = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse('<html>风控拦截</html>'));
    const bridge = new PaymentCheckoutBridge({
      enabled: true,
      baseUrl: 'https://stmini.new.tg/pay-bridge',
      returnUrl: 'https://api.example.com/api/payment/return',
      epayBaseUrl: 'https://ttzf8.com/api',
      upstreamHosts: ['payment.kyren.io'],
      fetchUpstream,
      fetchWechat,
    });

    const fallback = await bridge.wrapPaymentUrl({
      orderId: 'EP' + 'c'.repeat(30),
      paymentType: 'wxpay',
      payUrl: 'https://payment.kyren.io/epay/redirect/order_789/wechat-h5',
      amountCents: 1580,
    });
    expect(fallback.bridged).toBe(false);
    expect(fallback.url).toBe('https://payment.kyren.io/epay/redirect/order_789/wechat-h5');

    const untrusted = await bridge.wrapPaymentUrl({
      orderId: 'EP' + 'd'.repeat(30),
      paymentType: 'alipay',
      payUrl: 'https://127.0.0.1/internal',
      amountCents: 1580,
    });
    expect(untrusted.bridged).toBe(false);
    if (!untrusted.bridged) expect(untrusted.reason).toBe('upstream_host_not_allowed');
  });

  it('returns bridge URL immediately via preparePaymentUrl and resolves asynchronously', async () => {
    const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(WECHAT_SAMPLE_HTML));
    const fetchWechat = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(CHECKMWEB_SUCCESS_HTML));
    const onSettled = vi.fn();
    const bridge = new PaymentCheckoutBridge({
      enabled: true,
      baseUrl: '',
      notifyUrl: 'https://api.stmini.new.tg/api/payment/notify/ttzf',
      returnUrl: 'https://stmini.new.tg/return',
      epayBaseUrl: 'https://ttzf8.com/api',
      upstreamHosts: ['payment.kyren.io'],
      fetchUpstream,
      fetchWechat,
    });

    const prepared = bridge.preparePaymentUrl({
      orderId: 'EP' + '1'.repeat(30),
      paymentType: 'wxpay',
      payUrl: 'https://payment.kyren.io/epay/redirect/order_async/wechat-h5',
      amountCents: 1580,
      onSettled,
    });
    expect(prepared.prepared).toBe(true);
    if (!prepared.prepared) return;
    expect(prepared.url).toMatch(
      /^https:\/\/api\.stmini\.new\.tg\/api\/payment\/bridge\?t=[A-Za-z0-9_-]{32,1024}$/
    );

    const resolved = await bridge.resolveToken(prepared.token);
    expect(resolved?.status).toBe('ready');
    expect(resolved?.cacheHit).toBe(true);
    if (resolved?.status === 'ready') {
      expect(resolved.payload.kind).toBe('wechat_deeplink');
      if (resolved.payload.kind === 'wechat_deeplink') {
        expect(resolved.payload.intentUrl).toBe(
          buildWechatAndroidIntentUrl(resolved.payload.deeplink)
        );
        expect(resolved.payload.intentUrl).toMatch(
          /^intent:\/\/wap\/pay\?.*#Intent;scheme=weixin;package=com\.tencent\.mm;end$/
        );
        expect(renderPaymentBridgePage(resolved.payload)).toContain('intent://wap/pay?');
      }
    }
    expect(onSettled).toHaveBeenCalledWith(
      expect.objectContaining({
        bridged: true,
        kind: 'wechat_deeplink',
        kyrenFetchMs: expect.any(Number),
        wechatRedirectMs: expect.any(Number),
      })
    );
  });

  it('reports structured wapRedirectReason and step timings when Alipay redirect degrades', async () => {
    const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(ALIPAY_SAMPLE_HTML));
    const fetchAlipay = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse('<html>slow-or-non-3xx</html>', 502));
    const onSettled = vi.fn();
    const bridge = new PaymentCheckoutBridge({
      enabled: true,
      baseUrl: 'https://stmini.new.tg/pay-bridge',
      returnUrl: 'https://api.example.com/api/payment/return',
      epayBaseUrl: 'https://ttzf8.com/api',
      upstreamHosts: ['payment.kyren.io'],
      fetchUpstream,
      fetchAlipay,
    });

    const prepared = bridge.preparePaymentUrl({
      orderId: 'EP' + '9'.repeat(30),
      paymentType: 'alipay',
      payUrl: 'https://payment.kyren.io/epay/redirect/order_degrade',
      amountCents: 1580,
      returnSurface: 'android',
      productType: 'vip',
      onSettled,
    });
    expect(prepared.prepared).toBe(true);
    if (!prepared.prepared) return;
    const resolved = await bridge.resolveToken(prepared.token);
    expect(resolved?.status).toBe('ready');
    expect(resolved?.cacheHit).toBe(true);
    expect(onSettled).toHaveBeenCalledWith(
      expect.objectContaining({
        bridged: true,
        kind: 'alipay_form',
        wapRedirectResolved: false,
        wapRedirectReason: 'non_3xx_502',
        kyrenFetchMs: expect.any(Number),
        alipayRedirectMs: expect.any(Number),
      })
    );
  });

  it('expires degraded Alipay unwrap quickly so revisit can recover wapPayUrl via stateless ticket', async () => {
    let now = 1_700_000_000_000;
    const fetchUpstream = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => htmlResponse(ALIPAY_SAMPLE_HTML));
    const fetchAlipay = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(htmlResponse('<html>slow</html>', 502))
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: {
            location:
              'https://openapi.alipay.com/gateway.do?app_id=2021&method=alipay.trade.wap.pay',
          },
        })
      );
    const bridge = new PaymentCheckoutBridge({
      enabled: true,
      baseUrl: 'https://stmini.new.tg/pay-bridge',
      secret: 'shared-test-app-key',
      returnUrl: 'https://api.example.com/api/payment/return',
      epayBaseUrl: 'https://ttzf8.com/api',
      upstreamHosts: ['payment.kyren.io'],
      fetchUpstream,
      fetchAlipay,
      now: () => now,
    });

    const prepared = bridge.preparePaymentUrl({
      orderId: 'EP' + '8'.repeat(30),
      paymentType: 'alipay',
      payUrl: 'https://payment.kyren.io/epay/redirect/order_recover',
      amountCents: 1580,
      returnSurface: 'telegram',
    });
    expect(prepared.prepared).toBe(true);
    if (!prepared.prepared) return;

    const first = await bridge.resolveToken(prepared.token);
    expect(first?.status).toBe('ready');
    if (first?.status === 'ready' && first.payload.kind === 'alipay_form') {
      expect(first.payload.wapPayUrl).toBeUndefined();
    }

    now += 16_000;
    const recovered = await bridge.resolveToken(prepared.token);
    expect(recovered?.status).toBe('ready');
    expect(recovered?.cacheHit).toBe(false);
    if (recovered?.status === 'ready' && recovered.payload.kind === 'alipay_form') {
      expect(recovered.payload.wapPayUrl).toBe(
        'https://openapi.alipay.com/gateway.do?app_id=2021&method=alipay.trade.wap.pay'
      );
      expect(recovered.payload.appDeeplink).toContain('alipays://');
    }
  });

  it('resolves stateless encrypted token across separate backend instances without 410', async () => {
    let now = 1_700_000_000_000;
    const sharedSecret = 'shared-test-app-key';
    const bridgeA = new PaymentCheckoutBridge({
      enabled: true,
      baseUrl: 'https://api.stmini.new.tg/api/payment/bridge',
      secret: sharedSecret,
      notifyUrl: 'https://api.stmini.new.tg/api/payment/notify/ttzf',
      returnUrl: '',
      epayBaseUrl: 'https://ttzf8.com/api',
      upstreamHosts: ['payment.kyren.io'],
      fetchUpstream: vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(WECHAT_SAMPLE_HTML)),
      fetchWechat: vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(CHECKMWEB_SUCCESS_HTML)),
      now: () => now,
    });

    const prepared = bridgeA.preparePaymentUrl({
      orderId: 'EP' + '2'.repeat(30),
      paymentType: 'wxpay',
      payUrl: 'https://payment.kyren.io/epay/redirect/order_cross_instance/wechat-h5',
      amountCents: 1580,
      returnSurface: 'web',
    });
    expect(prepared.prepared).toBe(true);
    if (!prepared.prepared) return;
    expect(prepared.token.startsWith('t1_')).toBe(true);
    expect(prepared.url.length).toBeLessThan(400);

    // 模拟请求落到另一台空内存的实例（如 api.stmini.new.tg 或多副本实例 B）
    const bridgeB = new PaymentCheckoutBridge({
      enabled: true,
      baseUrl: 'https://api.stmini.new.tg/api/payment/bridge',
      secret: sharedSecret,
      notifyUrl: 'https://api.stmini.new.tg/api/payment/notify/ttzf',
      returnUrl: '',
      epayBaseUrl: 'https://ttzf8.com/api',
      upstreamHosts: ['payment.kyren.io'],
      fetchUpstream: vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(WECHAT_SAMPLE_HTML)),
      fetchWechat: vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(CHECKMWEB_SUCCESS_HTML)),
      now: () => now,
    });

    expect(bridgeB.inspectToken(prepared.token)).toEqual({
      orderId: 'EP' + '2'.repeat(30),
      paymentType: 'wxpay',
      returnSurface: 'web',
      createdAt: now,
    });
    const resolved = await bridgeB.resolveToken(prepared.token);
    expect(resolved?.status).toBe('ready');
    expect(resolved?.cacheHit).toBe(false);
    if (resolved?.status === 'ready') {
      expect(resolved.payload.kind).toBe('wechat_deeplink');
      expect(resolved.payload.returnSurface).toBe('web');
      const html = renderPaymentBridgePage(resolved.payload, {
        statusUrl: `/api/payment/bridge/status?t=${prepared.token}`,
        returnUrl: 'https://web.example/profile/recharge/order?payment=returned',
        returnLabel: '返回订单页',
        returnSurface: 'web',
      });
      expect(html).toContain('/api/payment/bridge/status?t=');
      expect(html).toContain('https://web.example/profile/recharge/order?payment=returned');
      expect(html).toContain('visibilitychange');
      expect(html).toContain('我已完成支付，返回订单页');

      const paidTgHtml = renderPaymentBridgePage(resolved.payload, {
        statusUrl: `/api/payment/bridge/status?t=${prepared.token}`,
        returnUrl: 'https://t.me/MIJINGAI_bot/app?startapp=payment_return_order',
        returnLabel: '返回 Telegram',
        returnSurface: 'telegram',
        alreadyPaid: true,
      });
      expect(paidTgHtml).toContain('支付成功，已到账');
      expect(paidTgHtml).toContain('https://t.me/MIJINGAI_bot/app?startapp=payment_return_order');
      expect(paidTgHtml).toContain("if (isIOS && data.returnSurface === 'telegram') return;");

      const androidBridgeHtml = renderPaymentBridgePage(resolved.payload, {
        statusUrl: `/api/payment/bridge/status?t=${prepared.token}`,
        returnUrl: 'mijing://payment-return?order_id=order_android_1',
        androidIntentUrl:
          'intent://payment-return?order_id=order_android_1#Intent;scheme=mijing;package=com.mijing.app;end',
        returnLabel: '返回秘境 App',
        returnSurface: 'android',
      });
      expect(androidBridgeHtml).toContain('mijing://payment-return?order_id=order_android_1');
      expect(androidBridgeHtml).toContain(
        'data-intent="intent://payment-return?order_id=order_android_1#Intent;scheme=mijing;package=com.mijing.app;end"'
      );
      expect(androidBridgeHtml).toContain('我已完成支付，返回秘境 App');

      const paidAndroidHtml = renderPaymentBridgePage(resolved.payload, {
        statusUrl: `/api/payment/bridge/status?t=${prepared.token}`,
        returnUrl: 'mijing://payment-return?order_id=order_android_1',
        androidIntentUrl:
          'intent://payment-return?order_id=order_android_1#Intent;scheme=mijing;package=com.mijing.app;end',
        returnLabel: '返回秘境 App',
        returnSurface: 'android',
        alreadyPaid: true,
      });
      expect(paidAndroidHtml).toContain('支付成功，已到账');
      expect(paidAndroidHtml).toContain('正在返回秘境 App');
      expect(paidAndroidHtml).toContain('intent://payment-return?order_id=order_android_1');
      expect(paidAndroidHtml).toContain('MiuiBrowser');
      expect(androidBridgeHtml).toContain('MiuiBrowser');
    }

    // 篡改密文或过期均拒绝返回 null (410)；改中间字符避免命中 base64url 末尾 4 bit 填充位（A..P 解码等价）
    const mid = Math.floor(prepared.token.length / 2);
    const tampered = `${prepared.token.slice(0, mid)}${prepared.token[mid] === 'A' ? 'Z' : 'A'}${prepared.token.slice(mid + 1)}`;
    expect(bridgeB.inspectToken(tampered)).toBeNull();
    expect(await bridgeB.resolveToken(tampered)).toBeNull();
    now += 20 * 60 * 1_000;
    const bridgeC = new PaymentCheckoutBridge({
      enabled: true,
      baseUrl: 'https://api.stmini.new.tg/api/payment/bridge',
      secret: sharedSecret,
      notifyUrl: 'https://api.stmini.new.tg/api/payment/notify/ttzf',
      returnUrl: '',
      epayBaseUrl: 'https://ttzf8.com/api',
      upstreamHosts: ['payment.kyren.io'],
      now: () => now,
    });
    expect(await bridgeC.resolveToken(prepared.token)).toBeNull();
  });

  it('expires stored tokens after TTL and renders expired page', () => {
    let now = 1_000_000;
    const store = new PaymentBridgeStore(() => now);
    const token = store.save({
      kind: 'wechat_deeplink',
      orderId: 'EP' + 'e'.repeat(30),
      amountCents: 100,
      deeplink: 'weixin://wap/pay?prepayid=1&package=2&noncestr=3&sign=4',
      expiresAt: now + 5_000,
    });
    expect(store.get(token)).not.toBeNull();
    now += 6_000;
    expect(store.get(token)).toBeNull();
    expect(renderBridgeExpiredPage()).toContain('支付链接已失效');
  });

  it('builds safe Android intent:// URLs only for valid weixin://wap/pay deeplinks', () => {
    expect(
      buildWechatAndroidIntentUrl('weixin://wap/pay?prepayid%3Dwx123&package=12345&sign=abc')
    ).toBe(
      'intent://wap/pay?prepayid%3Dwx123&package=12345&sign=abc#Intent;scheme=weixin;package=com.tencent.mm;end'
    );
    expect(buildWechatAndroidIntentUrl('https://evil.example.com/wap/pay?a=1')).toBeUndefined();
    expect(buildWechatAndroidIntentUrl('weixin://wap/pay?bad="quote"')).toBeUndefined();
  });
});
