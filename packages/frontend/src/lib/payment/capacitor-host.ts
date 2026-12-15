'use client';

import {
  closeAndroidInAppPayment,
  closeCapacitorBrowser,
  getCapacitorPlugins,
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
 * 通过 @capacitor/browser（Android 底层为 Chrome Custom Tabs）打开支付桥接页。
 * Custom Tabs 在拉起支付宝/微信后保持存活，用户支付完成切回后可触发桥接页智能回跳；
 * 不可用或抛错时降级到系统浏览器/当前窗口导航，避免阻塞付款。
 */
export async function openCapacitorPaymentBrowser(payUrl: string): Promise<boolean> {
  if (!isAllowedPaymentOpenUrl(payUrl)) return false;
  const normalizedUrl = payUrl.trim();
  const browser = getCapacitorPlugins().Browser;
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
 * 严格解析 mijing://payment-return?order_id=... 回跳链接：
 * 仅放行固定 scheme/host 与白名单格式订单号，禁止透传任意外部跳转地址。
 */
export function parseAndroidPaymentReturn(rawUrl: string): ParsedAndroidPaymentReturn | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'mijing:' || parsed.hostname !== 'payment-return') return null;
    const orderId = parsed.searchParams.get('order_id');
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
