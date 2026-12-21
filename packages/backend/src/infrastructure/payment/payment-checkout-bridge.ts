import { isIP } from 'node:net';
import type { PaymentProductType, PaymentType } from '@miniapp/shared';
import { config } from '../../platform/config.js';
import { clientFetch } from '../../platform/observability/fetch.js';
import { httpsPaymentUrl } from './epay-protocol.js';
import {
  buildUpstreamHostAllowlist,
  resolveBridgeBaseUrl,
} from './payment-checkout-bridge-parser.js';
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
import {
  ALIPAY_BRIDGE_TTL_MS,
  WECHAT_BRIDGE_TTL_MS,
  unwrapPaymentPayload,
  type UnwrapOutcome,
} from './payment-checkout-bridge-unwrap.js';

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

export type BridgeOutcomeSummary =
  | {
      bridged: true;
      kind: PaymentBridgePayload['kind'];
      targetHost: string;
      durationMs: number;
      kyrenFetchMs?: number;
      alipayRedirectMs?: number;
      wechatRedirectMs?: number;
      wapRedirectResolved?: boolean;
      wapRedirectReason?: string;
      wechatRedirectApplied?: boolean;
    }
  | {
      bridged: false;
      reason: string;
      durationMs: number;
      kyrenFetchMs?: number;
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

export interface BridgeTokenInspection {
  orderId: string;
  paymentType?: PaymentType;
  returnSurface?: BridgeReturnSurface;
  createdAt?: number;
  productType?: PaymentProductType;
}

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

  /** 校验桥接票据并提取 orderId 与来源端（不触发上游解包，供状态轮询与遥测接口使用）。 */
  inspectToken(token: string): BridgeTokenInspection | null {
    const now = this.options.now ?? Date.now;
    const ticket = decodeBridgeTicket(token, this.options.secret, now());
    if (ticket) {
      return {
        orderId: ticket.orderId,
        paymentType: ticket.paymentType,
        ...(ticket.returnSurface ? { returnSurface: ticket.returnSurface } : {}),
        ...(ticket.createdAt !== undefined ? { createdAt: ticket.createdAt } : {}),
        ...(ticket.productType ? { productType: ticket.productType } : {}),
      };
    }
    const cached = this.store.get(token);
    return cached
      ? {
          orderId: cached.orderId,
          paymentType: cached.kind === 'wechat_deeplink' ? 'wxpay' : 'alipay',
          ...(cached.returnSurface ? { returnSurface: cached.returnSurface } : {}),
        }
      : null;
  }

  async resolveToken(token: string): Promise<BridgeResolvedEntry | null> {
    const cached = await this.store.resolve(token);
    if (cached) return { ...cached, cacheHit: true };

    // 多副本、服务重启或跨服务（如 api.stmini.new.tg）场景下，通过无状态加密票据兜底解包。
    const now = this.options.now ?? Date.now;
    const ticket = decodeBridgeTicket(token, this.options.secret, now());
    if (!ticket) return null;
    const upstream = httpsPaymentUrl(ticket.payUrl);
    if (!upstream || !this.isAllowedUpstreamHost(upstream.hostname)) return null;

    const promise = this.unwrapPayload(upstream, ticket, now)
      .then((outcome): BridgeResolvedEntry => {
        if (outcome.ok) return { status: 'ready', payload: outcome.payload, cacheHit: false };
        return {
          status: 'fallback',
          fallbackUrl: ticket.payUrl,
          reason: outcome.reason,
          cacheHit: false,
        };
      })
      .catch(
        (): BridgeResolvedEntry => ({
          status: 'fallback',
          fallbackUrl: ticket.payUrl,
          reason: 'unexpected_error',
          cacheHit: false,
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
    productType?: PaymentProductType;
    baseUrlOverride?: string;
    onSettled?: (summary: BridgeOutcomeSummary) => void;
  }): BridgePrepareResult {
    const check = this.validateTarget(input.paymentType, input.payUrl, input.baseUrlOverride);
    if (!check.ok) {
      return { prepared: false, url: input.payUrl, reason: check.reason };
    }
    const now = this.options.now ?? Date.now;
    const createdAt = now();
    const ttlMs = input.paymentType === 'wxpay' ? WECHAT_BRIDGE_TTL_MS : ALIPAY_BRIDGE_TTL_MS;
    const expiresAt = createdAt + ttlMs;
    const startedAt = Date.now();
    const statelessToken =
      encodeBridgeTicket(
        {
          orderId: input.orderId,
          paymentType: input.paymentType,
          payUrl: input.payUrl,
          amountCents: input.amountCents,
          expiresAt,
          createdAt,
          ...(input.returnSurface ? { returnSurface: input.returnSurface } : {}),
          ...(input.productType ? { productType: input.productType } : {}),
        },
        this.options.secret
      ) ?? undefined;

    const promise = this.unwrapPayload(check.upstream, input, now)
      .then((outcome): BridgeResolvedEntry => {
        if (outcome.ok) {
          input.onSettled?.(toSuccessSummary(outcome, Date.now() - startedAt));
          return { status: 'ready', payload: outcome.payload };
        }
        input.onSettled?.({
          bridged: false,
          reason: outcome.reason,
          durationMs: Date.now() - startedAt,
          ...(outcome.kyrenFetchMs !== undefined ? { kyrenFetchMs: outcome.kyrenFetchMs } : {}),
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

  private unwrapPayload(
    upstream: URL,
    input: {
      orderId: string;
      paymentType: PaymentType;
      amountCents: number;
      returnSurface?: BridgeReturnSurface;
      signal?: AbortSignal;
    },
    now: () => number
  ): Promise<UnwrapOutcome> {
    return unwrapPaymentPayload(upstream, input, {
      fetchUpstream: this.options.fetchUpstream ?? fetchKyren,
      fetchAlipay: this.options.fetchAlipay ?? fetchAlipay,
      fetchWechat: this.options.fetchWechat ?? fetchWechat,
      notifyUrl: this.options.notifyUrl,
      returnUrl: this.options.returnUrl,
      webReturnUrl: this.options.webReturnUrl,
      androidReturnUrl: this.options.androidReturnUrl,
      now,
    });
  }

  private isAllowedUpstreamHost(hostname: string): boolean {
    const normalized = hostname.toLowerCase();
    if (!normalized || isIP(normalized) !== 0) return false;
    return this.allowedUpstreamHosts.has(normalized);
  }
}

function toSuccessSummary(
  outcome: Extract<UnwrapOutcome, { ok: true }>,
  durationMs: number
): Extract<BridgeOutcomeSummary, { bridged: true }> {
  return {
    bridged: true,
    kind: outcome.payload.kind,
    targetHost: outcome.targetHost,
    durationMs,
    ...(outcome.kyrenFetchMs !== undefined ? { kyrenFetchMs: outcome.kyrenFetchMs } : {}),
    ...(outcome.alipayRedirectMs !== undefined
      ? { alipayRedirectMs: outcome.alipayRedirectMs }
      : {}),
    ...(outcome.wechatRedirectMs !== undefined
      ? { wechatRedirectMs: outcome.wechatRedirectMs }
      : {}),
    ...(outcome.wapRedirectResolved !== undefined
      ? { wapRedirectResolved: outcome.wapRedirectResolved }
      : {}),
    ...(outcome.wapRedirectReason ? { wapRedirectReason: outcome.wapRedirectReason } : {}),
    ...(outcome.wechatRedirectApplied !== undefined
      ? { wechatRedirectApplied: outcome.wechatRedirectApplied }
      : {}),
  };
}

// Fastify 默认 maxParamLength=100 会拒绝长无状态票据路径参数，统一走 ?t= 查询参数。
function buildBridgeUrl(baseUrl: string, token: string): string {
  return `${baseUrl}?t=${encodeURIComponent(token)}`;
}
