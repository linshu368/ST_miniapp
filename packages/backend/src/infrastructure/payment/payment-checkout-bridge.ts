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
  isAllowedAlipayAction,
  parseAlipayBridgeHtml,
  parseWechatCheckmwebUrl,
  parseWechatDeeplink,
  resolveBridgeBaseUrl,
} from './payment-checkout-bridge-parser.js';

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

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const MAX_HTML_BYTES = 65_536;
const ALIPAY_TIMEOUT_MS = 4_000;
const WECHAT_STEP_TIMEOUT_MS = 3_500;
const ALIPAY_TTL_MS = 15 * 60 * 1_000;
const WECHAT_TTL_MS = 10 * 60 * 1_000;
const MAX_STORE_ENTRIES = 10_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,64}$/;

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

export interface PaymentBridgeOptions {
  enabled: boolean;
  baseUrl: string;
  returnUrl: string;
  epayBaseUrl: string;
  upstreamHosts: string[];
  fetchUpstream?: typeof fetch;
  fetchAlipay?: typeof fetch;
  fetchWechat?: typeof fetch;
  now?: () => number;
}

export class PaymentBridgeStore {
  private readonly entries = new Map<string, PaymentBridgePayload>();

  constructor(private readonly now: () => number = Date.now) {}

  save(payload: PaymentBridgePayload): string {
    this.pruneExpired();
    if (this.entries.size >= MAX_STORE_ENTRIES) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey) this.entries.delete(oldestKey);
    }
    const token = randomBytes(24).toString('base64url');
    this.entries.set(token, payload);
    return token;
  }

  get(token: string): PaymentBridgePayload | null {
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

  async wrapPaymentUrl(input: {
    orderId: string;
    paymentType: PaymentType;
    payUrl: string;
    amountCents: number;
    signal?: AbortSignal;
  }): Promise<BridgeWrapResult> {
    const startedAt = Date.now();
    const fail = (reason: string): BridgeWrapResult => ({
      bridged: false,
      url: input.payUrl,
      reason,
      durationMs: Date.now() - startedAt,
    });

    if (!this.options.enabled) return fail('disabled');
    const baseUrl = resolveBridgeBaseUrl(this.options.baseUrl, this.options.returnUrl);
    if (!baseUrl) return fail('base_url_missing');

    const upstream = httpsPaymentUrl(input.payUrl);
    if (!upstream || !this.isAllowedUpstreamHost(upstream.hostname)) {
      return fail('upstream_host_not_allowed');
    }

    const now = this.options.now ?? Date.now;
    if (input.paymentType === 'alipay') {
      return this.wrapAlipay(upstream, baseUrl, input, now, startedAt);
    }
    if (input.paymentType === 'wxpay') {
      return this.wrapWechat(upstream, baseUrl, input, now, startedAt);
    }
    return fail('unsupported_payment_type');
  }

  private async wrapAlipay(
    upstream: URL,
    baseUrl: string,
    input: { orderId: string; payUrl: string; amountCents: number; signal?: AbortSignal },
    now: () => number,
    startedAt: number
  ): Promise<BridgeWrapResult> {
    const html = await fetchBoundedHtml(
      this.options.fetchUpstream ?? fetchKyren,
      upstream.toString(),
      {},
      ALIPAY_TIMEOUT_MS,
      input.signal
    );
    if (!html.ok) {
      return {
        bridged: false,
        url: input.payUrl,
        reason: `upstream_${html.reason}`,
        durationMs: Date.now() - startedAt,
      };
    }

    const parsed = parseAlipayBridgeHtml(html.body);
    if (!parsed.ok) {
      return {
        bridged: false,
        url: input.payUrl,
        reason: parsed.reason,
        durationMs: Date.now() - startedAt,
      };
    }

    // 尝试二次解包：由服务端 POST 到支付宝国际网关拿 302 后的官方 WAP 支付链接，
    // 移动端可直接走 alipays:// 唤起本地支付宝 App，绕开 VPN 阻断 openapi.alipay.com TLS。
    const wapPayUrl =
      parsed.method === 'POST'
        ? await resolveAlipayWapRedirect(
            this.options.fetchAlipay ?? fetchAlipay,
            parsed.action,
            parsed.fields,
            input.signal
          )
        : null;
    const appDeeplink = wapPayUrl ? buildAlipayAppDeeplink(wapPayUrl) : undefined;

    const token = this.store.save({
      kind: 'alipay_form',
      orderId: input.orderId,
      amountCents: input.amountCents,
      action: parsed.action,
      method: parsed.method,
      charset: parsed.charset,
      fields: parsed.fields,
      ...(wapPayUrl ? { wapPayUrl, appDeeplink } : {}),
      expiresAt: now() + ALIPAY_TTL_MS,
    });
    return {
      bridged: true,
      url: `${baseUrl}/${token}`,
      kind: 'alipay_form',
      targetHost: new URL(wapPayUrl ?? parsed.action).hostname,
      durationMs: Date.now() - startedAt,
    };
  }

  private async wrapWechat(
    upstream: URL,
    baseUrl: string,
    input: { orderId: string; payUrl: string; amountCents: number; signal?: AbortSignal },
    now: () => number,
    startedAt: number
  ): Promise<BridgeWrapResult> {
    const first = await fetchBoundedHtml(
      this.options.fetchUpstream ?? fetchKyren,
      upstream.toString(),
      {},
      WECHAT_STEP_TIMEOUT_MS,
      input.signal
    );
    if (!first.ok) {
      return {
        bridged: false,
        url: input.payUrl,
        reason: `upstream_${first.reason}`,
        durationMs: Date.now() - startedAt,
      };
    }

    const checkmwebUrl = parseWechatCheckmwebUrl(first.body);
    if (!checkmwebUrl) {
      return {
        bridged: false,
        url: input.payUrl,
        reason: 'wechat_checkmweb_missing',
        durationMs: Date.now() - startedAt,
      };
    }

    // 微信 H5 checkmweb 强校验 Referer 域名，必须带上游授权域名的 Origin。
    const second = await fetchBoundedHtml(
      this.options.fetchWechat ?? fetchWechat,
      checkmwebUrl,
      { Referer: `${upstream.origin}/` },
      WECHAT_STEP_TIMEOUT_MS,
      input.signal
    );
    if (!second.ok) {
      return {
        bridged: false,
        url: input.payUrl,
        reason: `checkmweb_${second.reason}`,
        durationMs: Date.now() - startedAt,
      };
    }

    const deeplink = parseWechatDeeplink(second.body);
    if (!deeplink) {
      return {
        bridged: false,
        url: input.payUrl,
        reason: 'wechat_deeplink_missing',
        durationMs: Date.now() - startedAt,
      };
    }

    const token = this.store.save({
      kind: 'wechat_deeplink',
      orderId: input.orderId,
      amountCents: input.amountCents,
      deeplink,
      expiresAt: now() + WECHAT_TTL_MS,
    });
    return {
      bridged: true,
      url: `${baseUrl}/${token}`,
      kind: 'wechat_deeplink',
      targetHost: WECHAT_CHECKMWEB_HOST,
      durationMs: Date.now() - startedAt,
    };
  }

  private isAllowedUpstreamHost(hostname: string): boolean {
    const normalized = hostname.toLowerCase();
    if (!normalized || isIP(normalized) !== 0) return false;
    return this.allowedUpstreamHosts.has(normalized);
  }
}

async function resolveAlipayWapRedirect(
  fetcher: typeof fetch,
  action: string,
  fields: Record<string, string>,
  parentSignal?: AbortSignal
): Promise<string | null> {
  const signal = AbortSignal.any([
    AbortSignal.timeout(WECHAT_STEP_TIMEOUT_MS),
    ...(parentSignal ? [parentSignal] : []),
  ]);
  try {
    signal.throwIfAborted();
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(fields)) {
      if (key === 'sign' || key === 'sign_type') continue;
      params.set(key, value);
    }
    if (fields.sign) params.set('sign', fields.sign);
    if (fields.sign_type) params.set('sign_type', fields.sign_type);

    const response = await fetcher(action, {
      method: 'POST',
      redirect: 'manual',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'User-Agent': MOBILE_UA,
      },
      body: params.toString(),
      signal,
    });
    await response.body?.cancel();
    if (response.status < 300 || response.status >= 400) return null;
    const location = response.headers.get('location')?.trim();
    if (!location || !isAllowedAlipayAction(location)) return null;
    return location;
  } catch {
    return null;
  }
}

async function fetchBoundedHtml(
  fetcher: typeof fetch,
  url: string,
  extraHeaders: Record<string, string>,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<{ ok: true; body: string } | { ok: false; reason: string }> {
  const signal = AbortSignal.any([
    AbortSignal.timeout(timeoutMs),
    ...(parentSignal ? [parentSignal] : []),
  ]);
  try {
    signal.throwIfAborted();
    const response = await fetcher(url, {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      headers: {
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'User-Agent': MOBILE_UA,
        ...extraHeaders,
      },
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { ok: false, reason: `http_${response.status}` };
    }
    const body = await readBoundedText(response, signal);
    return { ok: true, body };
  } catch (err) {
    if (signal.aborted) return { ok: false, reason: 'timeout' };
    if (err instanceof RangeError) return { ok: false, reason: 'oversized' };
    return { ok: false, reason: 'network' };
  }
}

async function readBoundedText(response: Response, signal: AbortSignal): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_HTML_BYTES) throw new RangeError('oversized bridge response');
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    signal.removeEventListener('abort', cancel);
    void reader.cancel().catch(() => undefined);
  }
}
