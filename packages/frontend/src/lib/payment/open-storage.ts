import type { PaymentOrderStatus, PaymentProductType, PaymentType } from '@miniapp/shared';
import { accountScope } from '@/lib/auth/session';
import { safePaymentReturnTo } from '@/lib/utils/payment';

import { readSessionJson, removeSessionKey, writeSessionJson } from './session-storage';

/** 收银台链接没能保存或不合法时的原因；调用方据此决定是否仍打开外链。 */
export type PaymentOpenFailureKind = 'invalid_url' | 'storage_unavailable';

export const PAYMENT_OPEN_TTL_MS = 30 * 60 * 1000;
const VPN_NOTICE_CONFIRMED_TTL_MS = 12 * 60 * 60 * 1000;
// key 前缀沿用旧名，避免上线时正在支付的用户丢失已保存的收银台链接。
const STORAGE_KEY_PREFIX = 'st.replay.payment_open:';
const VPN_CONFIRMED_KEY_PREFIX = 'st.payment.vpn_notice_confirmed:';

type StoredPaymentOpen = {
  pay_url: string;
  returnTo: string | null;
  created_at: number;
  clicked_at?: number;
  order_created_at?: number;
  reopened_at?: number;
  payment_type?: PaymentType;
  product_type?: PaymentProductType;
};

export type PaymentOpenWriteInput = {
  orderId: string;
  payUrl: string;
  returnTo: string | null;
  now?: number;
  clickedAt?: number;
  orderCreatedAt?: number;
  paymentType?: PaymentType;
  productType?: PaymentProductType;
};

export type PaymentOpenMeta = {
  returnTo: string | null;
  createdAt: number;
  clickedAt?: number;
  orderCreatedAt?: number;
  reopenedAt?: number;
  paymentType?: PaymentType;
  productType?: PaymentProductType;
};

function storageKey(orderId: string): string {
  return `${STORAGE_KEY_PREFIX}${accountScope()}:${orderId}`;
}

/** 支付平台只返回 https 托管收银台；其他协议一律不打开。 */
export function isAllowedPaymentOpenUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function parseRecord(orderId: string, now: number): StoredPaymentOpen | null {
  const stored = readSessionJson<Partial<StoredPaymentOpen>>(storageKey(orderId));
  if (!stored || typeof stored.pay_url !== 'string' || typeof stored.created_at !== 'number') {
    return null;
  }
  if (now - stored.created_at > PAYMENT_OPEN_TTL_MS) {
    removeSessionKey(storageKey(orderId));
    return null;
  }
  if (!isAllowedPaymentOpenUrl(stored.pay_url)) {
    removeSessionKey(storageKey(orderId));
    return null;
  }
  return {
    pay_url: stored.pay_url,
    returnTo: typeof stored.returnTo === 'string' ? stored.returnTo : null,
    created_at: stored.created_at,
    ...(typeof stored.clicked_at === 'number' ? { clicked_at: stored.clicked_at } : {}),
    ...(typeof stored.order_created_at === 'number'
      ? { order_created_at: stored.order_created_at }
      : {}),
    ...(typeof stored.reopened_at === 'number' ? { reopened_at: stored.reopened_at } : {}),
    ...(stored.payment_type === 'alipay' || stored.payment_type === 'wxpay'
      ? { payment_type: stored.payment_type }
      : {}),
    ...(stored.product_type === 'credits' || stored.product_type === 'vip'
      ? { product_type: stored.product_type }
      : {}),
  };
}

export function persistPaymentOpen(
  input: PaymentOpenWriteInput
): PaymentOpenFailureKind | undefined {
  if (!isAllowedPaymentOpenUrl(input.payUrl)) return 'invalid_url';
  const written = writeSessionJson(storageKey(input.orderId), {
    pay_url: input.payUrl.trim(),
    returnTo: input.returnTo ? safePaymentReturnTo(input.returnTo) : null,
    created_at: input.now ?? Date.now(),
    ...(input.clickedAt !== undefined ? { clicked_at: input.clickedAt } : {}),
    ...(input.orderCreatedAt !== undefined ? { order_created_at: input.orderCreatedAt } : {}),
    ...(input.paymentType ? { payment_type: input.paymentType } : {}),
    ...(input.productType ? { product_type: input.productType } : {}),
  } satisfies StoredPaymentOpen);
  return written ? undefined : 'storage_unavailable';
}

export function readPaymentOpenUrl(orderId: string, now: number = Date.now()): string | null {
  return parseRecord(orderId, now)?.pay_url ?? null;
}

export function hasPaymentOpenUrl(orderId: string, now: number = Date.now()): boolean {
  return readPaymentOpenUrl(orderId, now) !== null;
}

export function readPaymentOpenMeta(
  orderId: string,
  now: number = Date.now()
): PaymentOpenMeta | null {
  const stored = parseRecord(orderId, now);
  if (!stored) return null;
  return {
    returnTo: stored.returnTo ? safePaymentReturnTo(stored.returnTo) : null,
    createdAt: stored.created_at,
    ...(stored.clicked_at !== undefined ? { clickedAt: stored.clicked_at } : {}),
    ...(stored.order_created_at !== undefined ? { orderCreatedAt: stored.order_created_at } : {}),
    ...(stored.reopened_at !== undefined ? { reopenedAt: stored.reopened_at } : {}),
    ...(stored.payment_type ? { paymentType: stored.payment_type } : {}),
    ...(stored.product_type ? { productType: stored.product_type } : {}),
  };
}

/** 继续支付旧单时记下重开时间，订单页据此区分"刚重新去付款"和"已经付完回来"。 */
export function markPaymentReopened(orderId: string, now: number = Date.now()): void {
  const stored = parseRecord(orderId, now);
  if (!stored) return;
  writeSessionJson(storageKey(orderId), {
    ...stored,
    reopened_at: now,
  } satisfies StoredPaymentOpen);
}

/** 本单最近一次去收银台的时间：重开 > 点击 > 写入记录。 */
export function paymentOpenStartedAt(meta: PaymentOpenMeta | null): number | null {
  if (!meta) return null;
  return meta.reopenedAt ?? meta.clickedAt ?? meta.createdAt;
}

export function clearPaymentOpen(orderId: string): void {
  removeSessionKey(storageKey(orderId));
}

export function clearPaymentOpenIfTerminal(orderId: string, status: PaymentOrderStatus): void {
  if (status === 'creating' || status === 'pending') return;
  clearPaymentOpen(orderId);
}

/** 同一会话内已确认过 TG VPN 提醒时记住 12 小时，避免换渠道或重试时反复打断下单。 */
export function hasConfirmedTelegramVpnNotice(now: number = Date.now()): boolean {
  const key = `${VPN_CONFIRMED_KEY_PREFIX}${accountScope()}`;
  const stored = readSessionJson<{ confirmed_at?: number }>(key);
  if (!stored || typeof stored.confirmed_at !== 'number') return false;
  if (now - stored.confirmed_at > VPN_NOTICE_CONFIRMED_TTL_MS) {
    removeSessionKey(key);
    return false;
  }
  return true;
}

export function markTelegramVpnNoticeConfirmed(now: number = Date.now()): void {
  writeSessionJson(`${VPN_CONFIRMED_KEY_PREFIX}${accountScope()}`, { confirmed_at: now });
}

export function paymentOrderPagePath(
  orderId: string,
  options: { paymentStarted?: boolean; returnTo?: string | null; paymentReturned?: boolean } = {}
): string {
  const search = new URLSearchParams();
  if (options.paymentStarted) search.set('payment_started', '1');
  if (options.paymentReturned) search.set('payment', 'returned');
  const returnTo = options.returnTo ? safePaymentReturnTo(options.returnTo) : null;
  if (returnTo) search.set('returnTo', returnTo);
  const query = search.toString();
  return `/profile/recharge/${encodeURIComponent(orderId)}${query ? `?${query}` : ''}`;
}

/** 旧等待页把 pay_url 写在 query：迁入 sessionStorage 后立刻从地址栏拿掉。 */
export function adoptPayUrlQueryIntoStorage(
  orderId: string,
  payUrlFromQuery: string | null,
  returnTo: string | null
): void {
  if (!payUrlFromQuery || typeof window === 'undefined') return;
  persistPaymentOpen({
    orderId,
    payUrl: payUrlFromQuery,
    returnTo,
  });
  const url = new URL(window.location.href);
  if (!url.searchParams.has('pay_url')) return;
  url.searchParams.delete('pay_url');
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState(window.history.state, '', next);
}
