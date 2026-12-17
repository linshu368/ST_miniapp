import { isIP } from 'node:net';
import type { PaymentType } from '@miniapp/shared';
import { config } from '../../platform/config.js';
import { clientFetch } from '../../platform/observability/fetch.js';
import { httpsPaymentUrl } from './epay-protocol.js';
import {
  WECHAT_CHECKMWEB_HOST,
  buildAlipayAppDeeplink,
  buildUpstreamHostAllowlist,
  parseAlipayBridgeHtml,
  parseWechatCheckmwebUrl,
  parseWechatDeeplink,
  resolveBridgeBaseUrl,
} from './payment-checkout-bridge-parser.js';
import { fetchBoundedHtml, resolveAlipayWapRedirect } from './payment-checkout-bridge-http.js';
import {
  decodeBridgeTicket,
  encodeBridgeTicket,
  type BridgeReturnSurface,
} from './payment-checkout-bridge-token.js';
import {
  PaymentBridgeStore,
  type BridgeResolvedEntry,
  type PaymentBridgePayload,
} from './payment-checkout-bridge-store.js';

export type { BridgeReturnSurface } from './payment-checkout-bridge-token.js';
export {
  PaymentBridgeStore,
  type BridgeResolvedEntry,
  type PaymentBridgePayload,
} from './payment-checkout-bridge-store.js';

export {
  buildAlipayAppDeeplink,
  parseAlipayBridgeHtml,
  parseWechatCheckmwebUrl,
  parseWechatDeeplink,
  resolveBridgeBaseUrl,
} from './payment-checkout-bridge-parser.js';

const fetchKyren = clientFetch('payment.bridge', 'kyren');
const fetchAlipay = clientFetch('payment.bridge', 'alipay');
const fetchWechat = clientFetch('payment.bridge', 'wechat');

const UPSTREAM_TIMEOUT_MS = 3_000;
const ALIPAY_REDIRECT_TIMEOUT_MS = 2_200;
const WECHAT_STEP_TIMEOUT_MS = 2_800;
const ALIPAY_TTL_MS = 15 * 60 * 1_000;
const WECHAT_TTL_MS = 10 * 60 * 1_000;

export type BridgeOutcomeSummary =
  | {
      bridged: true;
      kind: PaymentBridgePayload['kind'];
      targetHost: string;
      durationMs: number;
      wechatRedirectApplied?: boolean;
    }
  | {
      bridged: false;
      reason: string;
      durationMs: number;
    };

export type BridgeWrapResult =
  | {
      bridged: true;
      url: string;
      kind: PaymentBridgePayload['kind'];
      targetHost: string;
      durationMs: number;
    }
  | {
      bridged: false;
      url: string;
      reason: string;
      durationMs: number;
    };

export type BridgePrepareResult =
  | { prepared: true; url: string; token: string }
  | { prepared: false; url: string; reason: string };

export interface PaymentBridgeOptions {
  enabled: boolean;
  baseUrl: string;
  secret: string;
  notifyUrl: string;
  returnUrl: string;
  webReturnUrl: string;
  androidReturnUrl: string;
  epayBaseUrl: string;
  upstreamHosts: string[];
  fetchUpstream?: typeof fetch;
  fetchAlipay?: typeof fetch;
  fetchWechat?: typeof fetch;
  now?: () => number;
}

export class PaymentCheckoutBridge {
  private readonly options: PaymentBridgeOptions;
  private readonly store: PaymentBridgeStore;
  private readonly allowedUpstreamHosts: Set<string>;

  constructor(options: Partial<PaymentBridgeOptions> = {}, store?: PaymentBridgeStore) {
    this.options = {
      enabled: config.payment.bridge.enabled,
      baseUrl: config.payment.bridge.baseUrl,
      secret: config.payment.bridge.secret || config.payment.epay.appKey,
      notifyUrl: config.payment.notifyUrl,
      returnUrl: config.payment.returnUrl,
      webReturnUrl: process.env.WEB_PAYMENT_RETURN_URL?.trim() || '',
      androidReturnUrl: process.env.ANDROID_PAYMENT_RETURN_URL?.trim() || '',
      epayBaseUrl: config.payment.epay.baseUrl,
      upstreamHosts: config.payment.bridge.upstreamHosts,
      ...options,
    };
    this.store = store ?? new PaymentBridgeStore(this.options.now);
    this.allowedUpstreamHosts = buildUpstreamHostAllowlist(
      this.options.upstreamHosts,
      this.options.epayBaseUrl
    );
  }

  getPayload(token: string): PaymentBridgePayload | null {
    return this.store.get(token);
  }

  /** 校验桥接票据并提取 orderId 与来源端（不触发上游解包，供状态轮询接口使用）。 */
  inspectToken(token: string): { orderId: string; returnSurface?: BridgeReturnSurface } | null {
    const now = this.options.now ?? Date.now;
    const ticket = decodeBridgeTicket(token, this.options.secret, now());
    if (ticket) {
      return {
        orderId: ticket.orderId,
        ...(ticket.returnSurface ? { returnSurface: ticket.returnSurface } : {}),
      };
    }
    const cached = this.store.get(token);
    return cached
      ? {
          orderId: cached.orderId,
          ...(cached.returnSurface ? { returnSurface: cached.returnSurface } : {}),
        }
      : null;
  }

  async resolveToken(token: string): Promise<BridgeResolvedEntry | null> {
    const cached = await this.store.resolve(token);
    if (cached) return cached;

    // 多副本、服务重启或跨服务（如 api.stmini.new.tg）场景下，通过无状态加密票据兜底解包。
    const now = this.options.now ?? Date.now;
    const ticket = decodeBridgeTicket(token, this.options.secret, now());
    if (!ticket) return null;
    const upstream = httpsPaymentUrl(ticket.payUrl);
    if (!upstream || !this.isAllowedUpstreamHost(upstream.hostname)) return null;

    const promise = this.unwrapPayload(upstream, ticket, now)
      .then((outcome): BridgeResolvedEntry => {
        if (outcome.ok) return { status: 'ready', payload: outcome.payload };
        return { status: 'fallback', fallbackUrl: ticket.payUrl, reason: outcome.reason };
      })
      .catch(
        (): BridgeResolvedEntry => ({
          status: 'fallback',
          fallbackUrl: ticket.payUrl,
          reason: 'unexpected_error',
        })
      );
    this.store.savePending(promise, ticket.expiresAt, token);
    return promise;
  }

  /**
   * 建单后立刻返回自有域名桥接地址，同时在后台异步并行解包：
   * 把服务端解包耗时与手机切外部浏览器/TLS 握手耗时完全重叠，消除点击按钮的卡顿。
   */
  preparePaymentUrl(input: {
    orderId: string;
    paymentType: PaymentType;
    payUrl: string;
    amountCents: number;
    returnSurface?: BridgeReturnSurface;
    baseUrlOverride?: string;
    onSettled?: (summary: BridgeOutcomeSummary) => void;
  }): BridgePrepareResult {
    const check = this.validateTarget(input.paymentType, input.payUrl, input.baseUrlOverride);
    if (!check.ok) {
      return { prepared: false, url: input.payUrl, reason: check.reason };
    }
    const now = this.options.now ?? Date.now;
    const ttlMs = input.paymentType === 'wxpay' ? WECHAT_TTL_MS : ALIPAY_TTL_MS;
    const expiresAt = now() + ttlMs;
    const startedAt = Date.now();
    const statelessToken =
      encodeBridgeTicket(
        {
          orderId: input.orderId,
          paymentType: input.paymentType,
          payUrl: input.payUrl,
          amountCents: input.amountCents,
          expiresAt,
          ...(input.returnSurface ? { returnSurface: input.returnSurface } : {}),
        },
        this.options.secret
      ) ?? undefined;

    const promise = this.unwrapPayload(check.upstream, input, now)
      .then((outcome): BridgeResolvedEntry => {
        if (outcome.ok) {
          input.onSettled?.({
            bridged: true,
            kind: outcome.payload.kind,
            targetHost: outcome.targetHost,
            durationMs: Date.now() - startedAt,
            ...(outcome.wechatRedirectApplied !== undefined
              ? { wechatRedirectApplied: outcome.wechatRedirectApplied }
              : {}),
          });
          return { status: 'ready', payload: outcome.payload };
        }
        input.onSettled?.({
          bridged: false,
          reason: outcome.reason,
          durationMs: Date.now() - startedAt,
        });
        return { status: 'fallback', fallbackUrl: input.payUrl, reason: outcome.reason };
      })
      .catch((): BridgeResolvedEntry => {
        input.onSettled?.({
          bridged: false,
          reason: 'unexpected_error',
          durationMs: Date.now() - startedAt,
        });
        return { status: 'fallback', fallbackUrl: input.payUrl, reason: 'unexpected_error' };
      });

    const token = this.store.savePending(promise, expiresAt, statelessToken);
    return { prepared: true, url: buildBridgeUrl(check.baseUrl, token), token };
  }

  async wrapPaymentUrl(input: {
    orderId: string;
    paymentType: PaymentType;
    payUrl: string;
    amountCents: number;
    returnSurface?: BridgeReturnSurface;
    signal?: AbortSignal;
  }): Promise<BridgeWrapResult> {
    const startedAt = Date.now();
    const check = this.validateTarget(input.paymentType, input.payUrl);
    if (!check.ok) {
      return {
        bridged: false,
        url: input.payUrl,
        reason: check.reason,
        durationMs: Date.now() - startedAt,
      };
    }

    const outcome = await this.unwrapPayload(check.upstream, input, this.options.now ?? Date.now);
    if (!outcome.ok) {
      return {
        bridged: false,
        url: input.payUrl,
        reason: outcome.reason,
        durationMs: Date.now() - startedAt,
      };
    }

    const token = this.store.save(outcome.payload);
    return {
      bridged: true,
      url: buildBridgeUrl(check.baseUrl, token),
      kind: outcome.payload.kind,
      targetHost: outcome.targetHost,
      durationMs: Date.now() - startedAt,
    };
  }

  private validateTarget(
    paymentType: PaymentType,
    payUrl: string,
    baseUrlOverride?: string
  ): { ok: true; baseUrl: string; upstream: URL } | { ok: false; reason: string } {
    if (!this.options.enabled) return { ok: false, reason: 'disabled' };
    const baseUrl = resolveBridgeBaseUrl(
      baseUrlOverride || this.options.baseUrl,
      this.options.notifyUrl,
      this.options.returnUrl
    );
    if (!baseUrl) return { ok: false, reason: 'base_url_missing' };
    const upstream = httpsPaymentUrl(payUrl);
    if (!upstream || !this.isAllowedUpstreamHost(upstream.hostname)) {
      return { ok: false, reason: 'upstream_host_not_allowed' };
    }
    if (paymentType !== 'alipay' && paymentType !== 'wxpay') {
      return { ok: false, reason: 'unsupported_payment_type' };
    }
    return { ok: true, baseUrl, upstream };
  }

  private async unwrapPayload(
    upstream: URL,
    input: {
      orderId: string;
      paymentType: PaymentType;
      amountCents: number;
      returnSurface?: BridgeReturnSurface;
      signal?: AbortSignal;
    },
    now: () => number
  ): Promise<
    | {
        ok: true;
        payload: PaymentBridgePayload;
        targetHost: string;
        wechatRedirectApplied?: boolean;
      }
    | { ok: false; reason: string }
  > {
    if (input.paymentType === 'alipay') {
      return this.unwrapAlipay(upstream, input, now);
    }
    return this.unwrapWechat(upstream, input, now);
  }

  private async unwrapAlipay(
    upstream: URL,
    input: {
      orderId: string;
      amountCents: number;
      returnSurface?: BridgeReturnSurface;
      signal?: AbortSignal;
    },
    now: () => number
  ): Promise<
    { ok: true; payload: PaymentBridgePayload; targetHost: string } | { ok: false; reason: string }
  > {
    const html = await fetchBoundedHtml(
      this.options.fetchUpstream ?? fetchKyren,
      upstream.toString(),
      {},
      UPSTREAM_TIMEOUT_MS,
      input.signal
    );
    if (!html.ok) return { ok: false, reason: `upstream_${html.reason}` };

    const parsed = parseAlipayBridgeHtml(html.body);
    if (!parsed.ok) return { ok: false, reason: parsed.reason };

    const wapPayUrl =
      parsed.method === 'POST'
        ? await resolveAlipayWapRedirect(
            this.options.fetchAlipay ?? fetchAlipay,
            parsed.action,
            parsed.fields,
            ALIPAY_REDIRECT_TIMEOUT_MS,
            input.signal
          )
        : null;
    const appDeeplink = wapPayUrl ? buildAlipayAppDeeplink(wapPayUrl) : undefined;

    return {
      ok: true,
      targetHost: new URL(wapPayUrl ?? parsed.action).hostname,
      payload: {
        kind: 'alipay_form',
        orderId: input.orderId,
        amountCents: input.amountCents,
        action: parsed.action,
        method: parsed.method,
        charset: parsed.charset,
        fields: parsed.fields,
        ...(wapPayUrl ? { wapPayUrl, appDeeplink } : {}),
        ...(input.returnSurface ? { returnSurface: input.returnSurface } : {}),
        expiresAt: now() + ALIPAY_TTL_MS,
      },
    };
  }

  private async unwrapWechat(
    upstream: URL,
    input: {
      orderId: string;
      amountCents: number;
      returnSurface?: BridgeReturnSurface;
      signal?: AbortSignal;
    },
    now: () => number
  ): Promise<
    | {
        ok: true;
        payload: PaymentBridgePayload;
        targetHost: string;
        wechatRedirectApplied?: boolean;
      }
    | { ok: false; reason: string }
  > {
    const first = await fetchBoundedHtml(
      this.options.fetchUpstream ?? fetchKyren,
      upstream.toString(),
      {},
      WECHAT_STEP_TIMEOUT_MS,
      input.signal
    );
    if (!first.ok) return { ok: false, reason: `upstream_${first.reason}` };

    const checkmwebUrl = parseWechatCheckmwebUrl(first.body);
    if (!checkmwebUrl) return { ok: false, reason: 'wechat_checkmweb_missing' };

    const wechatFetcher = this.options.fetchWechat ?? fetchWechat;
    const headers = { Referer: `${upstream.origin}/` };
    const redirectUrl = this.buildWechatRedirectUrl(input.orderId, input.returnSurface);
    let deeplink: string | null = null;
    let wechatRedirectApplied = false;

    // 微信 H5 支付未带 redirect_url 时，iOS 付完默认跳回 Referer（payment.kyren.io）导致国内黑屏；
    // 优先附带自有域名回跳地址，若商户白名单拒绝则立刻回退原始 checkmwebUrl 保证不影响拉起支付。
    if (redirectUrl) {
      const attempt = await fetchBoundedHtml(
        wechatFetcher,
        appendWechatRedirectUrl(checkmwebUrl, redirectUrl),
        headers,
        WECHAT_STEP_TIMEOUT_MS,
        input.signal
      );
      deeplink = attempt.ok ? parseWechatDeeplink(attempt.body) : null;
      if (deeplink) wechatRedirectApplied = true;
    }

    if (!deeplink) {
      const second = await fetchBoundedHtml(
        wechatFetcher,
        checkmwebUrl,
        headers,
        WECHAT_STEP_TIMEOUT_MS,
        input.signal
      );
      if (!second.ok) return { ok: false, reason: `checkmweb_${second.reason}` };
      deeplink = parseWechatDeeplink(second.body);
      if (!deeplink) return { ok: false, reason: 'wechat_deeplink_missing' };
    }

    return {
      ok: true,
      targetHost: WECHAT_CHECKMWEB_HOST,
      wechatRedirectApplied,
      payload: {
        kind: 'wechat_deeplink',
        orderId: input.orderId,
        amountCents: input.amountCents,
        deeplink,
        ...(input.returnSurface ? { returnSurface: input.returnSurface } : {}),
        expiresAt: now() + WECHAT_TTL_MS,
      },
    };
  }

  private buildWechatRedirectUrl(
    orderId: string,
    returnSurface?: BridgeReturnSurface
  ): string | null {
    const rawBase =
      returnSurface === 'web'
        ? this.options.webReturnUrl
        : returnSurface === 'android'
          ? this.options.androidReturnUrl
          : this.options.returnUrl || deriveReturnUrlFromNotify(this.options.notifyUrl);
    const parsed = httpsPaymentUrl(rawBase);
    if (!parsed) return null;
    parsed.searchParams.set('order_id', orderId);
    if (returnSurface !== 'web' && returnSurface !== 'android') {
      parsed.searchParams.set('external', '1');
    }
    return parsed.toString();
  }

  private isAllowedUpstreamHost(hostname: string): boolean {
    const normalized = hostname.toLowerCase();
    if (!normalized || isIP(normalized) !== 0) return false;
    return this.allowedUpstreamHosts.has(normalized);
  }
}

// Fastify 默认 maxParamLength=100 会拒绝长无状态票据路径参数，统一走 ?t= 查询参数。
function buildBridgeUrl(baseUrl: string, token: string): string {
  return `${baseUrl}?t=${encodeURIComponent(token)}`;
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
