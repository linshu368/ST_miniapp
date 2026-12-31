import type { PaymentOrder, PaymentProductType, PaymentType } from '@miniapp/shared';

/** 只复用 15 分钟内建的单，更老的单用户多半已放弃，继续支付反而让人困惑。 */
export const REUSE_WINDOW_MS = 15 * 60_000;
/** 距过期不足 2 分钟时不复用：用户打开收银台再付款大概率赶不上，直接重新下单更稳。 */
export const REUSE_MIN_REMAINING_MS = 2 * 60_000;
export const SUPPORT_WINDOW_MS = 30 * 60_000;
export const SUPPORT_MIN_UNPAID = 2;

function createdMs(order: PaymentOrder): number {
  const ms = Date.parse(order.created_at);
  return Number.isFinite(ms) ? ms : 0;
}

function newestFirst(orders: readonly PaymentOrder[]): PaymentOrder[] {
  return [...orders].sort((a, b) => createdMs(b) - createdMs(a));
}

/**
 * 找同商品、同渠道、仍可继续支付的最新 pending 单。
 * 续付改由服务端 POST /api/payment/orders/:id/retry 刷新上游单号，不再强依赖本机残留旧链接；
 * hasStoredUrl 保留为可选过滤器以兼容既有调用与单测。
 */
export function findReusablePendingOrder(
  orders: readonly PaymentOrder[] | undefined,
  input: {
    productType: PaymentProductType;
    productId: string;
    paymentType: PaymentType;
    now: number;
    hasStoredUrl?: (orderId: string) => boolean;
  }
): PaymentOrder | null {
  if (!orders?.length) return null;
  for (const order of newestFirst(orders)) {
    if (order.status !== 'pending') continue;
    if ((order.product_type ?? 'credits') !== input.productType) continue;
    if (order.product_id !== input.productId) continue;
    if (order.payment_type !== input.paymentType) continue;
    if (input.now - createdMs(order) > REUSE_WINDOW_MS) continue;
    const expiresMs = Date.parse(order.expires_at);
    if (!Number.isFinite(expiresMs) || expiresMs - input.now < REUSE_MIN_REMAINING_MS) continue;
    if (input.hasStoredUrl && !input.hasStoredUrl(order.id)) continue;
    return order;
  }
  return null;
}

/**
 * 最近一次到账之后、30 分钟内没付成功的尝试次数；到账即视为问题已解决，从头计数。
 * 计入 superseded（续付替代旧单）：用户反复点「继续支付」刷新链接时，说明唤起/支付持续受阻，
 * 必须累加以便尽早露出换渠道主引导与客服兜底，不能因为旧单被归档就把失败计数永远卡在 1。
 */
export function countRecentUnpaidOrders(
  orders: readonly PaymentOrder[] | undefined,
  now: number
): number {
  if (!orders?.length) return 0;
  let count = 0;
  for (const order of newestFirst(orders)) {
    if (order.status === 'completed') break;
    if (order.status === 'creating') continue;
    if (now - createdMs(order) > SUPPORT_WINDOW_MS) break;
    count += 1;
  }
  return count;
}

export function shouldSuggestSupport(
  orders: readonly PaymentOrder[] | undefined,
  now: number
): boolean {
  return countRecentUnpaidOrders(orders, now) >= SUPPORT_MIN_UNPAID;
}

/** 近期已有成功支付记录的老客已熟悉支付流程，免重复弹三步 VPN 弹窗。 */
export function hasRecentCompletedOrder(orders: readonly PaymentOrder[] | undefined): boolean {
  return Boolean(orders?.some((order) => order.status === 'completed'));
}

export function otherPaymentType(type: PaymentType): PaymentType {
  return type === 'alipay' ? 'wxpay' : 'alipay';
}
