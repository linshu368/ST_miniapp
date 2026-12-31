import type { PaymentType } from '@miniapp/shared';
import { httpsPaymentUrl } from './epay-protocol.js';
import {
  WECHAT_CHECKMWEB_HOST,
  buildAlipayAndroidIntentUrl,
  buildAlipayAppDeeplink,
  buildWechatAndroidIntentUrl,
  parseAlipayBridgeHtml,
  parseWechatCheckmwebUrl,
  parseWechatDeeplink,
} from './payment-checkout-bridge-parser.js';
import { fetchBoundedHtml, resolveAlipayWapRedirect } from './payment-checkout-bridge-http.js';
import type { BridgeReturnSurface } from './payment-checkout-bridge-token.js';
import type { PaymentBridgePayload } from './payment-checkout-bridge-store.js';

// 跨境解包链路（Railway -> Kyren / Alipay Global / WeChat checkmweb）实测偶发 4.5s~6.5s 尾延迟；
// Android 切外部浏览器通常需 4~6s，放宽异步解包窗口可与切端耗时重叠，减少 wap_timeout 降级丢弃 appDeeplink。
const UPSTREAM_TIMEOUT_MS = 6_000;
const ALIPAY_REDIRECT_TIMEOUT_MS = 8_000;
const WECHAT_STEP_TIMEOUT_MS = 4_000;
export const ALIPAY_BRIDGE_TTL_MS = 15 * 60 * 1_000;
export const WECHAT_BRIDGE_TTL_MS = 10 * 60 * 1_000;

export type UnwrapOutcome =
  | {
      ok: true;
      payload: PaymentBridgePayload;
      targetHost: string;
      kyrenFetchMs?: number;
      alipayRedirectMs?: number;
      wechatRedirectMs?: number;
      wapRedirectResolved?: boolean;
      wapRedirectReason?: string;
      wechatRedirectApplied?: boolean;
    }
  | { ok: false; reason: string; kyrenFetchMs?: number };

export interface UnwrapDeps {
  fetchUpstream: typeof fetch;
  fetchAlipay: typeof fetch;
  fetchWechat: typeof fetch;
  notifyUrl: string;
  returnUrl: string;
  webReturnUrl: string;
  androidReturnUrl: string;
  now: () => number;
}

export async function unwrapPaymentPayload(
  upstream: URL,
  input: {
    orderId: string;
    paymentType: PaymentType;
    amountCents: number;
    returnSurface?: BridgeReturnSurface;
    signal?: AbortSignal;
  },
  deps: UnwrapDeps
): Promise<UnwrapOutcome> {
  if (input.paymentType === 'alipay') return unwrapAlipay(upstream, input, deps);
  return unwrapWechat(upstream, input, deps);
}

async function unwrapAlipay(
  upstream: URL,
  input: {
    orderId: string;
    amountCents: number;
    returnSurface?: BridgeReturnSurface;
    signal?: AbortSignal;
  },
  deps: UnwrapDeps
): Promise<UnwrapOutcome> {
  const html = await fetchBoundedHtml(
    deps.fetchUpstream,
    upstream.toString(),
    {},
    UPSTREAM_TIMEOUT_MS,
    input.signal
  );
  if (!html.ok)
    return { ok: false, reason: `upstream_${html.reason}`, kyrenFetchMs: html.durationMs };

  const parsed = parseAlipayBridgeHtml(html.body);
  if (!parsed.ok) return { ok: false, reason: parsed.reason, kyrenFetchMs: html.durationMs };

  const redirect =
    parsed.method === 'POST'
      ? await resolveAlipayWapRedirect(
          deps.fetchAlipay,
          parsed.action,
          parsed.fields,
          ALIPAY_REDIRECT_TIMEOUT_MS,
          input.signal
        )
      : null;
  const wapPayUrl = redirect?.ok ? redirect.url : undefined;
  const appDeeplink = wapPayUrl ? buildAlipayAppDeeplink(wapPayUrl) : undefined;
  const appIntentUrl = wapPayUrl ? buildAlipayAndroidIntentUrl(wapPayUrl) : undefined;
  const wapRedirectReason = redirect
    ? redirect.ok
      ? undefined
      : redirect.status
        ? `${redirect.reason}_${redirect.status}`
        : redirect.reason
    : 'method_not_post';

  return {
    ok: true,
    targetHost: new URL(wapPayUrl ?? parsed.action).hostname,
    kyrenFetchMs: html.durationMs,
    ...(redirect ? { alipayRedirectMs: redirect.durationMs } : {}),
    wapRedirectResolved: Boolean(wapPayUrl),
    ...(wapRedirectReason ? { wapRedirectReason } : {}),
    payload: {
      kind: 'alipay_form',
      orderId: input.orderId,
      amountCents: input.amountCents,
      action: parsed.action,
      method: parsed.method,
      charset: parsed.charset,
      fields: parsed.fields,
      ...(wapPayUrl ? { wapPayUrl, appDeeplink, ...(appIntentUrl ? { appIntentUrl } : {}) } : {}),
      ...(input.returnSurface ? { returnSurface: input.returnSurface } : {}),
      expiresAt: deps.now() + ALIPAY_BRIDGE_TTL_MS,
    },
  };
}

async function unwrapWechat(
  upstream: URL,
  input: {
    orderId: string;
    amountCents: number;
    returnSurface?: BridgeReturnSurface;
    signal?: AbortSignal;
  },
  deps: UnwrapDeps
): Promise<UnwrapOutcome> {
  const first = await fetchBoundedHtml(
    deps.fetchUpstream,
    upstream.toString(),
    {},
    WECHAT_STEP_TIMEOUT_MS,
    input.signal
  );
  if (!first.ok) {
    return { ok: false, reason: `upstream_${first.reason}`, kyrenFetchMs: first.durationMs };
  }

  const checkmwebUrl = parseWechatCheckmwebUrl(first.body);
  if (!checkmwebUrl) {
    return { ok: false, reason: 'wechat_checkmweb_missing', kyrenFetchMs: first.durationMs };
  }

  const headers = { Referer: `${upstream.origin}/` };
  const redirectUrl = buildWechatRedirectUrl(input.orderId, input.returnSurface, deps);
  let deeplink: string | null = null;
  let wechatRedirectApplied = false;
  let wechatRedirectMs = 0;

  // 微信 H5 支付未带 redirect_url 时，iOS 付完默认跳回 Referer（payment.kyren.io）导致国内黑屏；
  // 优先附带自有域名回跳地址，若商户白名单拒绝则立刻回退原始 checkmwebUrl 保证不影响拉起支付。
  if (redirectUrl) {
    const attempt = await fetchBoundedHtml(
      deps.fetchWechat,
      appendWechatRedirectUrl(checkmwebUrl, redirectUrl),
      headers,
      WECHAT_STEP_TIMEOUT_MS,
      input.signal
    );
    wechatRedirectMs += attempt.durationMs;
    deeplink = attempt.ok ? parseWechatDeeplink(attempt.body) : null;
    if (deeplink) wechatRedirectApplied = true;
  }

  if (!deeplink) {
    const second = await fetchBoundedHtml(
      deps.fetchWechat,
      checkmwebUrl,
      headers,
      WECHAT_STEP_TIMEOUT_MS,
      input.signal
    );
    wechatRedirectMs += second.durationMs;
    if (!second.ok) {
      return { ok: false, reason: `checkmweb_${second.reason}`, kyrenFetchMs: first.durationMs };
    }
    deeplink = parseWechatDeeplink(second.body);
    if (!deeplink) {
      return { ok: false, reason: 'wechat_deeplink_missing', kyrenFetchMs: first.durationMs };
    }
  }

  const intentUrl = buildWechatAndroidIntentUrl(deeplink);
  return {
    ok: true,
    targetHost: WECHAT_CHECKMWEB_HOST,
    kyrenFetchMs: first.durationMs,
    wechatRedirectMs,
    wechatRedirectApplied,
    payload: {
      kind: 'wechat_deeplink',
      orderId: input.orderId,
      amountCents: input.amountCents,
      deeplink,
      ...(intentUrl ? { intentUrl } : {}),
      ...(input.returnSurface ? { returnSurface: input.returnSurface } : {}),
      expiresAt: deps.now() + WECHAT_BRIDGE_TTL_MS,
    },
  };
}

function buildWechatRedirectUrl(
  orderId: string,
  returnSurface: BridgeReturnSurface | undefined,
  deps: Pick<UnwrapDeps, 'notifyUrl' | 'returnUrl' | 'webReturnUrl' | 'androidReturnUrl'>
): string | null {
  // Android 端必须携带自有域名的 /api/payment/return/android 作为 redirect_url：
  // 微信 H5 若省略 redirect_url，会把 Referer（payment.kyren.io）作为默认回跳地址并用外部浏览器打开；
  // 显式指向自有域名后，支持 App Links 的设备会直接拉回秘境 App，其余机型也会进入自有回跳页一键拉回。
  const rawBase =
    returnSurface === 'web'
      ? deps.webReturnUrl
      : returnSurface === 'android'
        ? deps.androidReturnUrl || deriveAndroidReturnUrlFromNotify(deps.notifyUrl)
        : deps.returnUrl || deriveReturnUrlFromNotify(deps.notifyUrl);
  const parsed = httpsPaymentUrl(rawBase);
  if (!parsed) return null;
  parsed.searchParams.set('order_id', orderId);
  if (returnSurface !== 'web' && returnSurface !== 'android') {
    parsed.searchParams.set('external', '1');
  }
  return parsed.toString();
}

function appendWechatRedirectUrl(checkmwebUrl: string, redirectUrl: string): string {
  const url = new URL(checkmwebUrl);
  url.searchParams.set('redirect_url', redirectUrl);
  return url.toString();
}

function deriveReturnUrlFromNotify(notifyUrl: string): string {
  const parsed = httpsPaymentUrl(notifyUrl);
  return parsed ? `${parsed.origin}/api/payment/return` : '';
}

function deriveAndroidReturnUrlFromNotify(notifyUrl: string): string {
  const base = deriveReturnUrlFromNotify(notifyUrl);
  return base ? `${base}/android` : '';
}
