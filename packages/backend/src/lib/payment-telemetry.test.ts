import { describe, expect, it } from 'vitest';
import { classifyPaymentBrowserFamily, classifyPaymentOs } from './payment-telemetry.js';

describe('classifyPaymentBrowserFamily', () => {
  it.each([
    ['', 'unknown'],
    [undefined, 'unknown'],
    ['Mozilla/5.0 (Linux; Android 14) MicroMessenger/8.0.50', 'wechat'],
    ['Mozilla/5.0 (Linux; Android 14) AlipayClient/10.5.0', 'alipay'],
    [
      'Mozilla/5.0 (Linux; Android 14; 23049RAD8C) Chrome/120.0 Mobile Safari/537.36 XiaoMi/MiuiBrowser/18.2',
      'miui',
    ],
    [
      'Mozilla/5.0 (Linux; Android 12; ALN-AL00) Chrome/114.0 Mobile Safari/537.36 HuaweiBrowser/15.0',
      'huawei',
    ],
    ['Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile HeyTapBrowser/40.8', 'oppo'],
    ['Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile VivoBrowser/18.1', 'vivo'],
    ['Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Quark/6.12', 'quark'],
    ['Mozilla/5.0 (Linux; Android 14) UCBrowser/15.5.0 Mobile', 'uc'],
    ['Mozilla/5.0 (Linux; Android 14) MQQBrowser/14.9 Mobile', 'qq'],
    ['Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile EdgA/120.0', 'edge'],
    [
      'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
      'android_webview',
    ],
    [
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36',
      'chrome',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      'safari',
    ],
    ['CustomHttpClient/1.0', 'other'],
  ] as const)('classifies %s as %s', (ua, expected) => {
    expect(classifyPaymentBrowserFamily(ua)).toBe(expected);
  });
});

describe('classifyPaymentOs', () => {
  it('detects ios, android, desktop, and unknown', () => {
    expect(classifyPaymentOs('iPhone')).toBe('ios');
    expect(classifyPaymentOs('Linux; Android 14')).toBe('android');
    expect(classifyPaymentOs('Windows NT 10.0')).toBe('desktop');
    expect(classifyPaymentOs(undefined)).toBe('unknown');
  });
});
