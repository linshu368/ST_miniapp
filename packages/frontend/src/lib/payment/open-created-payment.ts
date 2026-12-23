'use client';

import type { CreatePaymentOrderData } from '@miniapp/shared';

import { openPaymentUrl } from '@/lib/telegram';
import { isTelegramHost } from '@/lib/auth/session';
import { isAndroidNativeHost } from '@/lib/policy/runtime-surface';
import { isCapacitorNativeHost, openCapacitorPaymentBrowser } from './capacitor-host';

import {
  markPaymentReopened,
  paymentOrderPagePath,
  persistPaymentOpen,
  readPaymentOpenUrl,
} from './open-storage';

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
  launchPayment({
    router: input.router,
    orderId: input.result.order.id,
    payUrl: openFailureKind === 'invalid_url' ? null : input.result.pay_url,
    orderPath,
  });
}

const OWN_BRIDGE_PATH = /^\/api\/payment\/bridge(?:\/[A-Za-z0-9_-]+)?$/;

/**
 * 给自有支付中转页追加打开时刻 ot，中转页用同一设备时钟算出「openLink → 浏览器开始导航」的间隔。
 * 第三方收银台 URL 可能带签名，不能改，原样返回。
 */
export function withOpenTimestamp(payUrl: string, now: number = Date.now()): string {
  try {
    const url = new URL(payUrl);
    if (url.protocol !== 'https:' || !OWN_BRIDGE_PATH.test(url.pathname)) return payUrl;
    url.searchParams.set('ot', String(now));
    return url.toString();
  } catch {
    return payUrl;
  }
}

/** 先让订单等待页进栈，再按宿主打开收银台；payUrl 为空时只进订单页。 */
function launchPayment(input: {
  router: PaymentRouter;
  orderId: string;
  payUrl: string | null;
  orderPath: string;
}): void {
  const payUrl = input.payUrl ? withOpenTimestamp(input.payUrl) : null;
  if (isAndroidNativeHost() || isCapacitorNativeHost()) {
    // Capacitor 原生壳先让 WebView 原地进入订单等待页（自带 2s 轮询），再在 App 内 WebView 弹窗打开支付桥接页
    // 直接唤起支付宝/微信客户端，避免跳转系统浏览器；旧壳缺少原生插件时自动降级外部浏览器。
    input.router.push(input.orderPath);
    if (payUrl) void openCapacitorPaymentBrowser(payUrl, input.orderId);
    return;
  }
  if (!isTelegramHost() && payUrl) {
    // Browser Back returns to the owned order, even when the provider loses its return redirect.
    window.history.pushState(null, '', input.orderPath);
    window.location.assign(payUrl);
    return;
  }
  if (payUrl) openPaymentUrl(payUrl);
  input.router.push(input.orderPath);
}

/**
 * 充值/VIP 页"继续支付旧单"：不建新单，复用本机保存的收银台链接，走与新单相同的打开流程。
 * 链接已失效时返回 false，由调用方改走重新下单。
 */
export function continueStoredPayment(input: {
  router: PaymentRouter;
  orderId: string;
  returnTo: string | null;
}): boolean {
  const payUrl = readPaymentOpenUrl(input.orderId);
  if (!payUrl) return false;
  markPaymentReopened(input.orderId);
  launchPayment({
    router: input.router,
    orderId: input.orderId,
    payUrl,
    orderPath: paymentOrderPagePath(input.orderId, {
      paymentStarted: true,
      returnTo: input.returnTo,
    }),
  });
  return true;
}

/** 订单页"继续支付"复用已保存的外链。 */
export function reopenStoredPayment(input: { orderId: string }): boolean {
  const storedUrl = readPaymentOpenUrl(input.orderId);
  if (!storedUrl) return false;
  const payUrl = withOpenTimestamp(storedUrl);
  markPaymentReopened(input.orderId);
  if (isAndroidNativeHost() || isCapacitorNativeHost()) {
    void openCapacitorPaymentBrowser(payUrl, input.orderId);
    return true;
  }
  openPaymentUrl(payUrl);
  return true;
}
