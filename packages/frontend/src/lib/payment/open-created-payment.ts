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
  clickedAt?: number;
}): void {
  const orderCreatedAt = Date.parse(input.result.order.created_at);
  const openFailureKind = persistPaymentOpen({
    orderId: input.result.order.id,
    payUrl: input.result.pay_url,
    returnTo: input.returnTo,
    clickedAt: input.clickedAt,
    orderCreatedAt: Number.isFinite(orderCreatedAt) ? orderCreatedAt : Date.now(),
    paymentType: input.result.order.payment_type,
    productType: input.result.order.product_type ?? 'credits',
  });
  const orderPath = paymentOrderPagePath(input.result.order.id, {
    paymentStarted: true,
    returnTo: input.returnTo,
  });
  if (isAndroidNativeHost() || isCapacitorNativeHost()) {
    // Capacitor 原生壳先让 WebView 原地进入订单等待页（自带 2s 轮询），再在 App 内 WebView 弹窗打开支付桥接页
    // 直接唤起支付宝/微信客户端，避免跳转系统浏览器；旧壳缺少原生插件时自动降级外部浏览器。
    input.router.push(orderPath);
    if (openFailureKind !== 'invalid_url') {
      void openCapacitorPaymentBrowser(input.result.pay_url, input.result.order.id);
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
    void openCapacitorPaymentBrowser(payUrl, input.orderId);
    return true;
  }
  openPaymentUrl(payUrl);
  return true;
}
