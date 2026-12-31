import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderReturnWatcherScript } from './payment-bridge-return-script.js';
import { renderAlipayLaunchScript, renderWechatLaunchScript } from './payment-bridge-scripts.js';

interface MockElement {
  id: string;
  textContent: string;
  hidden: boolean;
  style: Record<string, string>;
  attrs: Record<string, string>;
  classes: Set<string>;
  classList: {
    add: (name: string) => void;
    contains: (name: string) => boolean;
  };
  listeners: Record<string, Array<(event?: unknown) => void>>;
  addEventListener: (event: string, fn: (event?: unknown) => void) => void;
  setAttribute: (name: string, value: string) => void;
}

function makeEl(id: string, textContent = ''): MockElement {
  const classes = new Set<string>();
  const attrs: Record<string, string> = {};
  const listeners: Record<string, Array<(event?: unknown) => void>> = {};
  return {
    id,
    textContent,
    hidden: false,
    style: {},
    attrs,
    classes,
    classList: {
      add: (name: string) => {
        classes.add(name);
      },
      contains: (name: string) => classes.has(name),
    },
    listeners,
    addEventListener: (event, fn) => {
      (listeners[event] ??= []).push(fn);
    },
    setAttribute: (name, value) => {
      attrs[name] = value;
    },
  };
}

function createDomEnv(options: {
  ua: string;
  payData: Record<string, unknown>;
  search?: string;
  performance?: Record<string, unknown>;
}) {
  const elements: Record<string, MockElement> = {
    'pay-data': makeEl('pay-data', JSON.stringify(options.payData)),
    title: makeEl('title'),
    hint: makeEl('hint'),
    status: makeEl('status'),
    'open-btn': makeEl('open-btn'),
    'app-btn': makeEl('app-btn'),
    'copy-btn': makeEl('copy-btn'),
    'return-btn': makeEl('return-btn'),
    'qr-wrap': makeEl('qr-wrap'),
  };
  elements['copy-btn']!.hidden = true;
  elements['qr-wrap']!.hidden = true;

  const docListeners: Record<string, Array<(event?: unknown) => void>> = {};
  const winListeners: Record<string, Array<(event?: unknown) => void>> = {};
  const location = {
    href: 'https://api.example.com/api/payment/bridge?t=tok',
    search: options.search ?? '?t=tok',
    replace: vi.fn(),
  };
  const document = {
    hidden: false,
    visibilityState: 'visible',
    body: { appendChild: vi.fn(), removeChild: vi.fn() },
    getElementById: (id: string) => elements[id] ?? null,
    createElement: () => makeEl('dyn'),
    addEventListener: (event: string, fn: (event?: unknown) => void) => {
      (docListeners[event] ??= []).push(fn);
    },
  };
  const window = {
    location,
    performance: options.performance,
    addEventListener: (event: string, fn: (event?: unknown) => void) => {
      (winListeners[event] ??= []).push(fn);
    },
  };
  const fetch = vi.fn();
  const sendBeacon = vi.fn((_url: string, _payload: string) => true);
  const context = vm.createContext({
    document,
    window,
    navigator: { userAgent: options.ua, sendBeacon },
    location,
    fetch,
    URL,
    Date,
    JSON,
    setTimeout,
    clearTimeout,
  });

  const emitDoc = (event: string) => (docListeners[event] ?? []).forEach((fn) => fn());
  const emitWin = (event: string, payload?: unknown) =>
    (winListeners[event] ?? []).forEach((fn) => fn(payload));

  return { context, document, elements, location, fetch, sendBeacon, emitDoc, emitWin };
}

async function flushMicrotasks(ticks = 8) {
  for (let i = 0; i < ticks; i += 1) await Promise.resolve();
}

describe('payment-bridge inline scripts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T07:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('compiles all generated inline scripts without syntax errors', () => {
    expect(() => new vm.Script(renderAlipayLaunchScript())).not.toThrow();
    expect(() => new vm.Script(renderWechatLaunchScript())).not.toThrow();
    expect(() => new vm.Script(renderReturnWatcherScript())).not.toThrow();
  });

  it('Alipay script blocks redirect inside WeChat and switches to copy mode', () => {
    const env = createDomEnv({
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0.48',
      payData: {
        wapPayUrl: 'https://openapi.alipay.com/gateway.do?a=1',
        appDeeplink: 'alipays://x',
      },
    });
    vm.runInContext(renderAlipayLaunchScript(), env.context);
    expect(env.location.href).toBe('https://api.example.com/api/payment/bridge?t=tok');
    expect(env.elements.title!.textContent).toBe('请在系统浏览器中打开');
    expect(env.elements['open-btn']!.hidden).toBe(true);
    expect(env.elements['app-btn']!.hidden).toBe(true);
    expect(env.elements['copy-btn']!.hidden).toBe(false);
  });

  it('Alipay script auto-opens WAP and promotes app-btn if user remains visible after 1.8s', () => {
    const env = createDomEnv({
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1',
      payData: {
        wapPayUrl: 'https://openapi.alipay.com/gateway.do?a=1',
        appDeeplink: 'alipays://x',
      },
    });
    vm.runInContext(renderAlipayLaunchScript(), env.context);
    expect(env.location.href).toBe('https://openapi.alipay.com/gateway.do?a=1');
    expect(env.elements['app-btn']!.classList.contains('ready')).toBe(false);

    vi.advanceTimersByTime(1800);
    expect(env.elements['app-btn']!.classList.contains('ready')).toBe(true);
    expect(env.elements.hint!.textContent).toContain('直接唤起支付宝 App');
    // iOS Safari 绝不自动强切 alipays://，避免弹窗报错或离开拦截页。
    vi.advanceTimersByTime(1000);
    expect(env.location.href).toBe('https://openapi.alipay.com/gateway.do?a=1');
  });

  it('Android external browser Alipay promotes app-btn at 1.2s and auto-rescues with alipays:// at 2.2s', () => {
    const token = 't1_' + 'D'.repeat(40);
    const env = createDomEnv({
      ua: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
      payData: {
        wapPayUrl: 'https://openapi.alipay.com/gateway.do?a=1',
        appDeeplink: 'alipays://platformapi/startapp?appId=20000067&url=x',
        returnSurface: 'telegram',
        telemetryUrl: '/api/payment/telemetry',
        telemetryToken: token,
      },
    });
    vm.runInContext(renderAlipayLaunchScript(), env.context);
    expect(env.location.href).toBe('https://openapi.alipay.com/gateway.do?a=1');

    vi.advanceTimersByTime(1200);
    expect(env.elements['app-btn']!.classList.contains('ready')).toBe(true);
    expect(env.location.href).toBe('https://openapi.alipay.com/gateway.do?a=1');

    vi.advanceTimersByTime(1000);
    expect(env.location.href).toBe('alipays://platformapi/startapp?appId=20000067&url=x');
  });

  it('Android native app WebView prefers alipays:// appDeeplink and falls back to appIntentUrl', () => {
    const deeplink = 'alipays://platformapi/startapp?appId=20000067&url=x';
    const intentUrl =
      'intent://platformapi/startapp?appId=20000067&url=x#Intent;scheme=alipays;package=com.eg.android.AlipayGphone;S.browser_fallback_url=https%3A%2F%2Fopenapi.alipay.com%2Fgateway.do;end';
    const env = createDomEnv({
      ua: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
      payData: {
        wapPayUrl: 'https://openapi.alipay.com/gateway.do?a=1',
        appDeeplink: deeplink,
        appIntentUrl: intentUrl,
        returnSurface: 'android',
      },
    });
    vm.runInContext(renderAlipayLaunchScript(), env.context);
    expect(env.location.href).toBe(deeplink);
    expect(env.elements.hint!.textContent).toContain('直唤支付宝 App');

    const fallbackEnv = createDomEnv({
      ua: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
      payData: {
        wapPayUrl: 'https://openapi.alipay.com/gateway.do?a=1',
        appIntentUrl: intentUrl,
        returnSurface: 'android',
      },
    });
    vm.runInContext(renderAlipayLaunchScript(), fallbackEnv.context);
    expect(fallbackEnv.location.href).toBe(intentUrl);
  });

  it('Android WeChat script highlights open-btn at 1.2s, upgrades Pure Chrome to intent://, and updates stalled CTA at 3s', () => {
    const token = 't1_' + 'E'.repeat(40);
    const intentUrl =
      'intent://wap/pay?prepayid=wx123#Intent;scheme=weixin;package=com.tencent.mm;end';
    const env = createDomEnv({
      ua: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
      payData: {
        deeplink: 'weixin://wap/pay?prepayid=wx123',
        intentUrl,
        returnSurface: 'telegram',
        telemetryUrl: '/api/payment/telemetry',
        telemetryToken: token,
      },
    });
    vm.runInContext(renderWechatLaunchScript(), env.context);
    expect(env.location.href).toBe('weixin://wap/pay?prepayid=wx123');
    expect(env.elements['open-btn']!.classList.contains('ready')).toBe(false);
    expect(env.elements['open-btn']!.attrs.href).toBeUndefined();

    vi.advanceTimersByTime(1200);
    expect(env.elements['open-btn']!.classList.contains('ready')).toBe(true);
    expect(env.elements['open-btn']!.attrs.href).toBe(intentUrl);
    expect(env.elements.hint!.textContent).toContain('立即打开微信支付');

    vi.advanceTimersByTime(1800);
    expect(env.elements['return-btn']!.textContent).toBe('拉不起微信？返回改用支付宝');
    expect(env.elements.hint!.textContent).toContain('支付宝');
    expect(JSON.parse(String(env.sendBeacon.mock.calls[1]![1]))).toMatchObject({
      t: token,
      stage: 'bridge_to_cashier',
      outcome: 'stalled',
      launch_mode: 'wechat_intent',
    });
  });

  it('Android domestic browser keeps weixin:// on 1.2s highlight and only switches to intent:// after stalled manual tap', () => {
    const token = 't1_' + 'F'.repeat(40);
    const intentUrl =
      'intent://wap/pay?prepayid=wx456#Intent;scheme=weixin;package=com.tencent.mm;end';
    const env = createDomEnv({
      ua: 'Mozilla/5.0 (Linux; Android 14; 23049RAD8C) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36 XiaoMi/MiuiBrowser/18.2',
      payData: {
        deeplink: 'weixin://wap/pay?prepayid=wx456',
        intentUrl,
        returnSurface: 'telegram',
        telemetryUrl: '/api/payment/telemetry',
        telemetryToken: token,
      },
    });
    vm.runInContext(renderWechatLaunchScript(), env.context);

    vi.advanceTimersByTime(1200);
    expect(env.elements['open-btn']!.classList.contains('ready')).toBe(true);
    // 国产浏览器在 1.2s 高亮阶段保留裸 weixin:// 兼容微信双开。
    expect(env.elements['open-btn']!.attrs.href).toBeUndefined();

    (env.elements['open-btn']!.listeners.click ?? []).forEach((fn) => fn());
    expect(JSON.parse(String(env.sendBeacon.mock.calls[1]![1]))).toMatchObject({
      stage: 'bridge_to_cashier',
      outcome: 'manual_tap',
      launch_mode: 'wechat_deeplink',
    });

    vi.advanceTimersByTime(1500);
    expect(env.elements['open-btn']!.attrs.href).toBe(intentUrl);
  });

  it('Alipay script does not mutate hint when user already switched out to Alipay app', () => {
    const env = createDomEnv({
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1',
      payData: {
        wapPayUrl: 'https://openapi.alipay.com/gateway.do?a=1',
        appDeeplink: 'alipays://x',
      },
    });
    vm.runInContext(renderAlipayLaunchScript(), env.context);
    env.document.hidden = true;
    vi.advanceTimersByTime(2000);
    expect(env.elements['app-btn']!.classList.contains('ready')).toBe(false);
  });

  it('Alipay degraded form-submit mode highlights open-btn after 2.5s when still visible', () => {
    const env = createDomEnv({
      ua: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
      payData: {
        action: 'https://api-sea-global.alipayplus.com/gateway.do',
        method: 'GET',
        fields: { partner: '2088', sign: 'abc' },
        wapPayUrl: null,
        appDeeplink: null,
      },
    });
    delete env.elements['app-btn'];
    vm.runInContext(renderAlipayLaunchScript(), env.context);
    expect(env.elements.hint!.textContent).toContain('通过支付宝网关跳转');
    expect(env.elements['open-btn']!.classList.contains('ready')).toBe(false);

    vi.advanceTimersByTime(2500);
    expect(env.elements['open-btn']!.classList.contains('ready')).toBe(true);
    expect(env.elements.hint!.textContent).toContain('重试打开支付宝');
  });

  it('Alipay script reports bridge_to_cashier succeeded on visibility hide and stalled after 3s if stuck', () => {
    const token = 't1_' + 'B'.repeat(40);
    const leftEnv = createDomEnv({
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1',
      payData: {
        wapPayUrl: 'https://openapi.alipay.com/gateway.do?a=1',
        appDeeplink: 'alipays://x',
        telemetryUrl: '/api/payment/telemetry',
        telemetryToken: token,
      },
    });
    vm.runInContext(renderAlipayLaunchScript(), leftEnv.context);
    vi.advanceTimersByTime(320);
    leftEnv.document.visibilityState = 'hidden';
    leftEnv.document.hidden = true;
    leftEnv.emitDoc('visibilitychange');
    // iOS Safari 优先走 keepalive fetch，避免紧跟跳转丢弃 sendBeacon。
    expect(leftEnv.fetch).toHaveBeenCalledTimes(2);
    expect(leftEnv.fetch.mock.calls[0]![0]).toBe('/api/payment/telemetry');
    expect(
      JSON.parse(String((leftEnv.fetch.mock.calls[0]![1] as { body: string }).body))
    ).toMatchObject({
      t: token,
      stage: 'bridge_load',
      outcome: 'succeeded',
      launch_mode: 'wap',
    });
    expect(leftEnv.fetch.mock.calls[1]![0]).toBe('/api/payment/telemetry');
    expect(
      JSON.parse(String((leftEnv.fetch.mock.calls[1]![1] as { body: string }).body))
    ).toMatchObject({
      t: token,
      stage: 'bridge_to_cashier',
      outcome: 'succeeded',
      launch_mode: 'wap',
      duration_ms: 320,
    });

    const stuckEnv = createDomEnv({
      ua: 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile',
      payData: {
        action: 'https://api-sea-global.alipayplus.com/gateway.do',
        method: 'GET',
        fields: { sign: 'x' },
        wapPayUrl: null,
        telemetryUrl: '/api/payment/telemetry',
        telemetryToken: token,
      },
    });
    vm.runInContext(renderAlipayLaunchScript(), stuckEnv.context);
    vi.advanceTimersByTime(3000);
    expect(stuckEnv.sendBeacon).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(stuckEnv.sendBeacon.mock.calls[1]![1]))).toMatchObject({
      t: token,
      stage: 'bridge_to_cashier',
      outcome: 'stalled',
      launch_mode: 'form_submit',
    });
  });

  it('bridge_load carries navigation timing and open gap from the client ot stamp', () => {
    const timeOrigin = Date.now();
    const env = createDomEnv({
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1',
      payData: {
        wapPayUrl: 'https://openapi.alipay.com/gateway.do?a=1',
        telemetryUrl: '/api/payment/telemetry',
        telemetryToken: 't1_' + 'C'.repeat(40),
      },
      search: `?t=tok&ot=${timeOrigin - 7_400}`,
      performance: {
        timeOrigin,
        now: () => 850.4,
        getEntriesByType: () => [
          {
            domainLookupStart: 10,
            domainLookupEnd: 40,
            connectStart: 40,
            connectEnd: 160,
            requestStart: 160,
            responseStart: 360,
          },
        ],
      },
    });
    vm.runInContext(renderAlipayLaunchScript(), env.context);
    expect(
      JSON.parse(String((env.fetch.mock.calls[0]![1] as { body: string }).body))
    ).toMatchObject({
      stage: 'bridge_load',
      duration_ms: 850,
      timing: { open_gap_ms: 7_400, dns_ms: 30, connect_ms: 120, ttfb_ms: 200, ready_ms: 850 },
    });
  });

  it('Return watcher interrupts silent fallback timer on visibility return and polls immediately with 1s burst', async () => {
    const env = createDomEnv({
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 Safari/604.1',
      payData: {
        statusUrl: 'https://api.example.com/api/payment/bridge/status?t=tok',
        returnUrl: 'https://t.me/bot/app?startapp=payment_return_1',
        returnSurface: 'telegram',
      },
    });
    env.fetch
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: { status: 'pending', paid: false } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: { status: 'pending', paid: false } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: { status: 'completed', paid: true } }),
      });

    vm.runInContext(renderReturnWatcherScript(), env.context);

    // Fallback silent timer starts polling at 3.5s
    vi.advanceTimersByTime(3500);
    await flushMicrotasks();
    expect(env.fetch).toHaveBeenCalledTimes(1);

    // User switches to Alipay and back 400ms later (well before 2s/3s timer would fire)
    env.document.visibilityState = 'hidden';
    env.emitDoc('visibilitychange');
    env.document.visibilityState = 'visible';
    env.emitDoc('visibilitychange');
    await flushMicrotasks();

    expect(env.fetch).toHaveBeenCalledTimes(2);
    expect(env.elements['return-btn']!.classList.contains('ready')).toBe(true);
    expect(env.elements.status!.textContent).toContain('正在确认支付结果');

    // Fast burst fires next check in 1s (not 2s/3s) and switches iOS to manual Universal Link tap state
    vi.advanceTimersByTime(1000);
    await flushMicrotasks();
    expect(env.fetch).toHaveBeenCalledTimes(3);
    expect(env.location.replace).not.toHaveBeenCalled();
    expect(env.elements.title!.textContent).toBe('支付成功，已到账');
    expect(env.elements['return-btn']!.textContent).toBe('点击返回 Telegram');
  });

  it('Return watcher deduplicates overlapping fetch and redirects immediately on Android paid', async () => {
    const env = createDomEnv({
      ua: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
      payData: {
        statusUrl: 'https://api.example.com/api/payment/bridge/status?t=tok',
        returnUrl: 'https://t.me/bot/app?startapp=payment_return_2',
        returnSurface: 'telegram',
      },
    });
    let resolveFirst!: (v: unknown) => void;
    env.fetch
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: { status: 'completed', paid: true } }),
      });

    vm.runInContext(renderReturnWatcherScript(), env.context);
    env.document.visibilityState = 'hidden';
    env.emitDoc('visibilitychange');
    env.document.visibilityState = 'visible';
    env.emitDoc('visibilitychange');
    env.emitWin('focus');

    // Rapid visibilitychange + focus must not fire concurrent duplicate fetches
    expect(env.fetch).toHaveBeenCalledTimes(1);

    resolveFirst({
      ok: true,
      json: async () => ({ success: true, data: { status: 'pending', paid: false } }),
    });
    await flushMicrotasks();

    // Deferred immediate re-check ran cleanly right after the first settled and redirected
    expect(env.fetch).toHaveBeenCalledTimes(2);
    expect(env.location.replace).toHaveBeenCalledWith(
      'https://t.me/bot/app?startapp=payment_return_2'
    );
  });
});
