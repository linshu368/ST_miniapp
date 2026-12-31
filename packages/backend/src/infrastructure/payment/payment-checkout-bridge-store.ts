import { randomBytes } from 'node:crypto';
import type { BridgeReturnSurface } from './payment-checkout-bridge-token.js';

const MAX_STORE_ENTRIES = 10_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,1024}$/;
// 解包降级（fallback 或支付宝缺失 wapPayUrl）只短缓存 15s：既挡住瞬时并发刷新，又不把偶发超时锁死 15 分钟。
export const DEGRADED_BRIDGE_CACHE_TTL_MS = 15_000;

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
      appIntentUrl?: string;
      returnSurface?: BridgeReturnSurface;
      expiresAt: number;
    }
  | {
      kind: 'wechat_deeplink';
      orderId: string;
      amountCents: number;
      deeplink: string;
      intentUrl?: string;
      returnSurface?: BridgeReturnSurface;
      expiresAt: number;
    };

export type BridgeResolvedEntry =
  | { status: 'ready'; payload: PaymentBridgePayload; cacheHit?: boolean }
  | { status: 'fallback'; fallbackUrl: string; reason: string; cacheHit?: boolean };

type BridgeStoreEntry =
  | { status: 'ready'; payload: PaymentBridgePayload; expiresAt: number }
  | { status: 'fallback'; fallbackUrl: string; reason: string; expiresAt: number }
  | { status: 'pending'; promise: Promise<BridgeResolvedEntry>; expiresAt: number };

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
        const degradedAlipay =
          resolved.payload.kind === 'alipay_form' && !resolved.payload.wapPayUrl;
        const entryExpiresAt = degradedAlipay
          ? Math.min(resolved.payload.expiresAt, this.now() + DEGRADED_BRIDGE_CACHE_TTL_MS)
          : resolved.payload.expiresAt;
        this.entries.set(token, {
          status: 'ready',
          payload: resolved.payload,
          expiresAt: entryExpiresAt,
        });
      } else {
        this.entries.set(token, {
          status: 'fallback',
          fallbackUrl: resolved.fallbackUrl,
          reason: resolved.reason,
          expiresAt: Math.min(expiresAt, this.now() + DEGRADED_BRIDGE_CACHE_TTL_MS),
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
