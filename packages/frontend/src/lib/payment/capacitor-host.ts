'use client';

import {
  closeAndroidInAppPayment,
  closeCapacitorBrowser,
  getCapacitorPlugins,
  openAndroidInAppPayment,
} from '@/lib/native/capacitor-bridge';
import { isAllowedPaymentOpenUrl, paymentOrderPagePath, readPaymentOpenMeta } from './open-storage';

const SAFE_PAYMENT_ORDER_ID_RE = /^[A-Za-z0-9_-]{1,200}$/;

interface CapacitorGlobal {
  Capacitor?: {
    isNativePlatform?: () => boolean;
  };
}

export interface ParsedAndroidPaymentReturn {
  orderId: string | null;
  targetPath: string;
}

/** 仅在浏览器运行时安全检测 Capacitor 原生宿主，不破坏 Next.js SSR 或非 Android 构建。 */
export function isCapacitorNativeHost(): boolean {
  if (typeof window === 'undefined') return false;
  return (window as unknown as CapacitorGlobal).Capacitor?.isNativePlatform?.() === true;
}

/**
 * Android 支付拉起统一入口：
 * 优先走原生 AndroidPaymentPlugin 在 App 内弹窗 WebView 加载支付桥接页并直接唤起支付宝/微信（不跳转系统浏览器）；
 * 若旧版壳未注册该插件或调用失败，再降级到 @capacitor/browser（Chrome Custom Tabs / 系统浏览器）。
 */
export async function openCapacitorPaymentBrowser(
  payUrl: string,
  orderId?: string
): Promise<boolean> {
  if (!isAllowedPaymentOpenUrl(payUrl)) return false;
  const normalizedUrl = payUrl.trim();
  const plugins = getCapacitorPlugins();
  if (plugins.AndroidPayment?.openPayment) {
    const result = await openAndroidInAppPayment(normalizedUrl, orderId);
    if (result !== 'invalid') return true;
  }
  const browser = plugins.Browser;
  if (browser?.open) {
    try {
      await browser.open({ url: normalizedUrl, presentationStyle: 'popover' });
      return true;
    } catch {
      // Custom Tabs 不可用时降级到系统浏览器。
    }
  }
  if (typeof window !== 'undefined') {
    const opened = window.open(normalizedUrl, '_system');
    if (opened) return true;
    window.location.assign(normalizedUrl);
    return true;
  }
  return false;
}

/** 尝试收起支付 Chrome Custom Tabs（并兼容关闭旧壳可能残留的应用内支付弹窗）。 */
export async function closeCapacitorPaymentBrowser(): Promise<void> {
  await Promise.all([closeCapacitorBrowser(), closeAndroidInAppPayment()]);
}

/**
 * 严格解析 Android 支付回跳链接（兼容自定义协议 mijing://payment-return 与 App Links HTTPS 回跳）：
 * 仅放行固定 scheme/host/path 与白名单格式订单号，禁止透传任意外部跳转地址。
 */
export function parseAndroidPaymentReturn(rawUrl: string): ParsedAndroidPaymentReturn | null {
  try {
    const parsed = new URL(rawUrl);
    const isCustomScheme = parsed.protocol === 'mijing:' && parsed.hostname === 'payment-return';
    const isAppLinkReturn =
      parsed.protocol === 'https:' &&
      parsed.hostname === 'api.themijing.com' &&
      parsed.pathname === '/api/payment/return/android';
    if (!isCustomScheme && !isAppLinkReturn) return null;
    const orderId = parsed.searchParams.get('order_id') ?? parsed.searchParams.get('out_trade_no');
    if (orderId && SAFE_PAYMENT_ORDER_ID_RE.test(orderId)) {
      const storedReturnTo = readPaymentOpenMeta(orderId)?.returnTo ?? null;
      return {
        orderId,
        targetPath: paymentOrderPagePath(orderId, {
          paymentReturned: true,
          returnTo: storedReturnTo,
        }),
      };
    }
    return {
      orderId: null,
      targetPath: '/profile/orders?payment=returned',
    };
  } catch {
    return null;
  }
}
