'use client';

import type { CreatePaymentOrderData } from '@miniapp/shared';

import { openPaymentUrl } from '@/lib/telegram';
import { isTelegramHost } from '@/lib/auth/session';
import { isAndroidNativeHost } from '@/lib/policy/runtime-surface';
import { openAndroidInAppPayment } from '@/lib/native/capacitor-bridge';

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
  if (isAndroidNativeHost()) {
    // Android 壳保留主 WebView 在订单页，经原生 AndroidPaymentPlugin 在应用内直接唤起支付宝（不跳系统浏览器）。
    input.router.push(orderPath);
    if (openFailureKind !== 'invalid_url') {
      void openAndroidInAppPayment(input.result.pay_url, input.result.order.id);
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
  if (isAndroidNativeHost()) {
    void openAndroidInAppPayment(payUrl, input.orderId);
    return true;
  }
  openPaymentUrl(payUrl);
  return true;
}
