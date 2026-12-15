'use client';

import type { CreatePaymentOrderData } from '@miniapp/shared';

import { openPaymentUrl } from '@/lib/telegram';
import { isTelegramHost } from '@/lib/auth/session';
import { isAndroidNativeHost } from '@/lib/policy/runtime-surface';
import { isCapacitorNativeHost, openCapacitorPaymentBrowser } from './capacitor-host';

import { paymentOrderPagePath, persistPaymentOpen, readPaymentOpenUrl } from './open-storage';

interface PaymentRouter {
  push: (href: string) => void;
}

/**
 * 充值页和 VIP 页共用这一条外链打开和订单等待跳转。
 * 订单轮询仍在既有订单页，不在这里再做一套。
 */
export function openCreatedPayment(input: {
  router: PaymentRouter;
  result: CreatePaymentOrderData;
  returnTo: string | null;
}): void {
  const openFailureKind = persistPaymentOpen({
    orderId: input.result.order.id,
    payUrl: input.result.pay_url,
    returnTo: input.returnTo,
  });
  const orderPath = paymentOrderPagePath(input.result.order.id, {
    paymentStarted: true,
    returnTo: input.returnTo,
  });
  if (isAndroidNativeHost() || isCapacitorNativeHost()) {
    // Capacitor 原生壳先让 WebView 原地进入订单等待页（自带 2s 轮询），再经 Chrome Custom Tabs 打开支付桥接页；
    // 这样即使未触发 Scheme 回跳，用户切回 App 后仍停留在自己的订单页且登录态与路由栈不丢失。
    input.router.push(orderPath);
    if (openFailureKind !== 'invalid_url') {
      void openCapacitorPaymentBrowser(input.result.pay_url);
    }
    return;
  }
  if (!isTelegramHost() && openFailureKind !== 'invalid_url') {
    // Browser Back returns to the owned order, even when the provider loses its return redirect.
    window.history.pushState(null, '', orderPath);
    window.location.assign(input.result.pay_url);
    return;
  }
  if (openFailureKind !== 'invalid_url') openPaymentUrl(input.result.pay_url);
  input.router.push(orderPath);
}

/** 订单页"继续支付"复用已保存的外链。 */
export function reopenStoredPayment(input: { orderId: string }): boolean {
  const payUrl = readPaymentOpenUrl(input.orderId);
  if (!payUrl) return false;
  if (isAndroidNativeHost() || isCapacitorNativeHost()) {
    void openCapacitorPaymentBrowser(payUrl);
    return true;
  }
  openPaymentUrl(payUrl);
  return true;
}
