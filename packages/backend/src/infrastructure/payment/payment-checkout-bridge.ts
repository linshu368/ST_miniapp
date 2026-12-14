import { randomBytes } from 'node:crypto';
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
import { decodeBridgeTicket, encodeBridgeTicket } from './payment-checkout-bridge-token.js';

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
const MAX_STORE_ENTRIES = 10_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,1024}$/;

export type PaymentBridgePayload =
  | {
      kind: 'alipay_form';
      orderId: string;
      amountCents: number;
      action: string;
      method: 'POST' | 'GET';
      charset: string;
      fields: Record<string, string>;
      wapPayUrl?: string;
      appDeeplink?: string;
      expiresAt: number;
    }
  | {
      kind: 'wechat_deeplink';
      orderId: string;
      amountCents: number;
      deeplink: string;
      expiresAt: number;
    };

export type BridgeResolvedEntry =
  | { status: 'ready'; payload: PaymentBridgePayload }
  | { status: 'fallback'; fallbackUrl: string; reason: string };

type BridgeStoreEntry =
  | { status: 'ready'; payload: PaymentBridgePayload; expiresAt: number }
  | { status: 'fallback'; fallbackUrl: string; reason: string; expiresAt: number }
  | { status: 'pending'; promise: Promise<BridgeResolvedEntry>; expiresAt: number };

export type BridgeOutcomeSummary =
  | {
      bridged: true;
      kind: PaymentBridgePayload['kind'];
      targetHost: string;
      durationMs: number;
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
  epayBaseUrl: string;
  upstreamHosts: string[];
  fetchUpstream?: typeof fetch;
  fetchAlipay?: typeof fetch;
  fetchWechat?: typeof fetch;
  now?: () => number;
}

export class PaymentBridgeStore {
  private readonly entries = new Map<string, BridgeStoreEntry>();

  constructor(private readonly now: () => number = Date.now) {}

  save(payload: PaymentBridgePayload): string {
    return this.insertEntry({ status: 'ready', payload, expiresAt: payload.expiresAt });
  }

  savePending(
    promise: Promise<BridgeResolvedEntry>,
    expiresAt: number,
    explicitToken?: string
  ): string {
    const token = this.insertEntry({ status: 'pending', promise, expiresAt }, explicitToken);
    void promise.then((resolved) => {
      if (!this.entries.has(token)) return;
      if (resolved.status === 'ready') {
        this.entries.set(token, {
          status: 'ready',
          payload: resolved.payload,
          expiresAt: resolved.payload.expiresAt,
        });
      } else {
        this.entries.set(token, {
          status: 'fallback',
          fallbackUrl: resolved.fallbackUrl,
          reason: resolved.reason,
          expiresAt,
        });
      }
    });
    return token;
  }

  get(token: string): PaymentBridgePayload | null {
    const entry = this.readValidEntry(token);
    return entry?.status === 'ready' ? entry.payload : null;
  }

  async resolve(token: string): Promise<BridgeResolvedEntry | null> {
    const entry = this.readValidEntry(token);
    if (!entry) return null;
    if (entry.status === 'ready') return { status: 'ready', payload: entry.payload };
    if (entry.status === 'fallback') {
      return { status: 'fallback', fallbackUrl: entry.fallbackUrl, reason: entry.reason };
    }
    return entry.promise;
  }

  private insertEntry(entry: BridgeStoreEntry, explicitToken?: string): string {
    this.pruneExpired();
    if (this.entries.size >= MAX_STORE_ENTRIES) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey) this.entries.delete(oldestKey);
    }
    const token =
      explicitToken && TOKEN_PATTERN.test(explicitToken)
        ? explicitToken
        : randomBytes(24).toString('base64url');
    this.entries.set(token, entry);
    return token;
  }

  private readValidEntry(token: string): BridgeStoreEntry | null {
    if (!TOKEN_PATTERN.test(token)) return null;
    const entry = this.entries.get(token);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(token);
      return null;
    }
    return entry;
  }

  private pruneExpired(): void {
    const current = this.now();
    for (const [key, value] of this.entries) {
      if (value.expiresAt <= current) this.entries.delete(key);
    }
  }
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
      signal?: AbortSignal;
    },
    now: () => number
  ): Promise<
    { ok: true; payload: PaymentBridgePayload; targetHost: string } | { ok: false; reason: string }
  > {
    if (input.paymentType === 'alipay') {
      return this.unwrapAlipay(upstream, input, now);
    }
    return this.unwrapWechat(upstream, input, now);
  }

  private async unwrapAlipay(
    upstream: URL,
    input: { orderId: string; amountCents: number; signal?: AbortSignal },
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
        expiresAt: now() + ALIPAY_TTL_MS,
      },
    };
  }

  private async unwrapWechat(
    upstream: URL,
    input: { orderId: string; amountCents: number; signal?: AbortSignal },
    now: () => number
  ): Promise<
    { ok: true; payload: PaymentBridgePayload; targetHost: string } | { ok: false; reason: string }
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

    const second = await fetchBoundedHtml(
      this.options.fetchWechat ?? fetchWechat,
      checkmwebUrl,
      { Referer: `${upstream.origin}/` },
      WECHAT_STEP_TIMEOUT_MS,
      input.signal
    );
    if (!second.ok) return { ok: false, reason: `checkmweb_${second.reason}` };

    const deeplink = parseWechatDeeplink(second.body);
    if (!deeplink) return { ok: false, reason: 'wechat_deeplink_missing' };

    return {
      ok: true,
      targetHost: WECHAT_CHECKMWEB_HOST,
      payload: {
        kind: 'wechat_deeplink',
        orderId: input.orderId,
        amountCents: input.amountCents,
        deeplink,
        expiresAt: now() + WECHAT_TTL_MS,
      },
    };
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
