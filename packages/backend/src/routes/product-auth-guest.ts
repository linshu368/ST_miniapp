import type { FastifyInstance } from 'fastify';
import {
  GUEST_CHAT_TURN_LIMIT,
  GUEST_DAILY_CAP,
  fail,
  ok,
  type ProductSession,
} from '@miniapp/shared';
import { readSessionCookie } from '../middleware/product-auth.js';
import { issueGuestSession, readProductSession } from '../features/product-auth/repository.js';
import { requireEmailEnabled, sessionCookie } from '../features/product-auth/settings.js';
import { ProductAuthError } from '../features/product-auth/types.js';
import { readGuestChatUsage } from '../features/conversations/guest-limit.js';
import { observation } from '../platform/observability/runtime.js';

/**
 * Web 游客选「先以游客身份聊聊」时才签发临时身份（只看不聊的游客不建）。
 * 已有有效会话（游客或已登录）直接返回它，重复点击不会多建身份。
 * 在 productAuthRoutes 作用域内注册，共用本站来源校验、限频与错误处理。
 */
export function registerGuestSessionRoute(app: FastifyInstance) {
  // @frontend-ready: true
  app.post('/api/auth/guest', { bodyLimit: 256 }, async (request, reply) => {
    requireEmailEnabled();
    if (request.headers['x-init-data'])
      return reply.status(400).send(fail('BAD_REQUEST', 'Telegram 内无需游客身份'));
    const cookie = readSessionCookie(request);
    const current = cookie ? await readProductSession(cookie) : null;
    if (current) {
      observation.emit('auth.guest.session', 'auth.product_session', {
        outcome: 'succeeded',
        stage: 'reused',
      });
      return ok<ProductSession>({
        userId: current.businessUserId,
        method: current.method,
        displayName: current.method === 'guest' ? '游客' : '你',
        expiresAt: null,
        ...(current.method === 'guest'
          ? { guestChat: await readGuestChatUsage(current.businessUserId) }
          : {}),
      });
    }
    const issued = await issueGuestSession(GUEST_DAILY_CAP);
    if (!issued) {
      observation.emit('auth.guest.session', 'auth.product_session', {
        outcome: 'rejected',
        stage: 'capacity',
        error_code: 'GUEST_CAPACITY',
      });
      throw new ProductAuthError(429, 'GUEST_CAPACITY', '今天游客名额满了，注册后就能聊');
    }
    observation.emit('auth.guest.session', 'auth.product_session', {
      outcome: 'succeeded',
      stage: 'issued',
    });
    reply.header('Set-Cookie', sessionCookie(issued.value));
    return ok<ProductSession>({
      userId: issued.userId,
      method: 'guest',
      displayName: '游客',
      expiresAt: issued.expiresAt,
      guestChat: { used: 0, limit: GUEST_CHAT_TURN_LIMIT, exhausted: false },
    });
  });
}
