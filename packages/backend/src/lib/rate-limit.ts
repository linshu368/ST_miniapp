import { createHash } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { fail } from '@miniapp/shared';
import { isProductSessionUser, type ProductUser } from '../features/product-auth/types.js';

export function rateLimitUserKey(user: ProductUser | undefined): string | null {
  if (!user) return null;
  return isProductSessionUser(user) ? user.businessUserId : String(user.id);
}

export interface FixedWindowLimiterOptions {
  /** 仅用于日志事件分类，不含用户/IP 信息。 */
  name: string;
  maxRequests: number;
  windowMs: number;
  maxKeys?: number;
}

interface WindowEntry {
  at: number;
  count: number;
}

/**
 * 进程内有界固定窗口限流器：定期清理过期键避免每次请求 O(N) 扫描；
 * 仅对 IP 做 SHA-256 截断哈希后作为键，绝不在内存键或日志中保存明文 IP。
 */
export function createFixedWindowLimiter(options: FixedWindowLimiterOptions) {
  const maxKeys = options.maxKeys ?? 5_000;
  const sweepIntervalMs = Math.max(10_000, Math.floor(options.windowMs / 2));
  const retryAfter = String(Math.max(1, Math.ceil(options.windowMs / 1_000)));
  const windows = new Map<string, WindowEntry>();
  let lastSweepAt = 0;

  function sweep(now: number): void {
    if (now - lastSweepAt < sweepIntervalMs && windows.size < Math.floor(maxKeys * 0.9)) return;
    lastSweepAt = now;
    for (const [key, entry] of windows) {
      if (now - entry.at >= options.windowMs) windows.delete(key);
    }
  }

  function bucketKey(request: FastifyRequest, userKey?: string | null): string {
    if (userKey) return `u:${userKey}`;
    const hashedIp = createHash('sha256')
      .update(request.ip || 'unknown')
      .digest('hex')
      .slice(0, 16);
    return `ip:${hashedIp}`;
  }

  return function enforce(
    request: FastifyRequest,
    reply: FastifyReply,
    userKey?: string | null
  ): boolean {
    const now = Date.now();
    sweep(now);
    const key = bucketKey(request, userKey);
    const existing = windows.get(key);
    const entry =
      existing && now - existing.at < options.windowMs ? existing : { at: now, count: 0 };
    if (entry.count >= options.maxRequests || (!existing && windows.size >= maxKeys)) {
      request.log.warn(
        { event: 'http.rate_limited', limiter: options.name, route: request.routeOptions.url },
        '请求触发限流保护'
      );
      reply.header('Retry-After', retryAfter);
      void reply.status(429).send(fail('RATE_LIMITED', '请求过于频繁，请稍后再试'));
      return false;
    }
    entry.count += 1;
    windows.set(key, entry);
    return true;
  };
}
