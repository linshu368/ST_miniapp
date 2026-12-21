import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { fail } from '@miniapp/shared';
import { assertMiniappSessionOrigin, assertProductOrigin } from './settings.js';

export function registerProductAuthLimits(app: FastifyInstance) {
  // Fixed window per address, bounded process memory. Edge limits remain required across replicas.
  const windows = new Map<string, { at: number; count: number }>();
  const accountWindows = new Map<string, { at: number; count: number }>();
  let lastIpSweep = 0;
  let lastAccountSweep = 0;
  const sweepExpired = (
    store: Map<string, { at: number; count: number }>,
    now: number,
    lastSweep: number
  ): number => {
    if (now - lastSweep < 30_000 && store.size < 4_500) return lastSweep;
    for (const [key, value] of store) if (now - value.at >= 60_000) store.delete(key);
    return now;
  };
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Referrer-Policy', 'no-referrer');
    if (request.method !== 'POST') return;
    try {
      if (request.routeOptions.url === '/api/auth/telegram/miniapp-session') {
        assertMiniappSessionOrigin(request.headers.origin);
      } else {
        assertProductOrigin(request.headers.origin);
      }
    } catch {
      return reply.status(403).send(fail('FORBIDDEN', '请从本站操作'));
    }
    const now = Date.now();
    lastIpSweep = sweepExpired(windows, now, lastIpSweep);
    const existing = windows.get(request.ip);
    const window = existing && now - existing.at < 60_000 ? existing : { at: now, count: 0 };
    // Railway may present the same proxy address for many users. Keep this a capacity
    // ceiling; the parsed account below owns the tighter credential-attempt limit.
    if (window.count >= 1_200 || (!existing && windows.size >= 5_000)) {
      reply.header('Retry-After', '60');
      return reply.status(429).send(fail('RATE_LIMITED', '操作频繁，请稍后再试'));
    }
    window.count++;
    windows.set(request.ip, window);
  });
  app.addHook('preValidation', async (request, reply) => {
    if (request.method !== 'POST' || !request.routeOptions.url?.startsWith('/api/auth/email/'))
      return;
    const body = request.body;
    if (
      !body ||
      typeof body !== 'object' ||
      !('email' in body) ||
      typeof body.email !== 'string' ||
      body.email.length > 254
    )
      return;
    const key = createHash('sha256').update(body.email.trim().toLowerCase()).digest('hex');
    const now = Date.now();
    lastAccountSweep = sweepExpired(accountWindows, now, lastAccountSweep);
    const existing = accountWindows.get(key);
    const window = existing && now - existing.at < 60_000 ? existing : { at: now, count: 0 };
    if (window.count >= 12 || (!existing && accountWindows.size >= 5_000)) {
      reply.header('Retry-After', '60');
      return reply.status(429).send(fail('RATE_LIMITED', '操作频繁，请稍后再试'));
    }
    window.count++;
    accountWindows.set(key, window);
  });
}
