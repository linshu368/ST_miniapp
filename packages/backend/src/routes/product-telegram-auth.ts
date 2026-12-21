import type { FastifyInstance } from 'fastify';
import {
  fail,
  ok,
  TelegramLoginStartSchema,
  type ProductSession,
  type TelegramLoginStartData,
} from '@miniapp/shared';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireTelegramAuth } from '../middleware/auth.js';
import { readProductCookie, readSessionCookie } from '../middleware/product-auth.js';
import { sessionCookie } from '../features/product-auth/settings.js';
import {
  issueTelegramMiniappSession,
  readProductSession,
} from '../features/product-auth/repository.js';
import { renewSessionOnUse } from '../features/product-auth/renewal.js';
import {
  completeTelegramLogin,
  oidcCookie,
  OIDC_COOKIE,
  startTelegramLogin,
} from '../features/product-auth/oidc.js';
import { isProductSessionUser, ProductAuthError } from '../features/product-auth/types.js';
import { observation } from '../platform/observability/runtime.js';
import { getProductAuthConfig } from '../platform/runtime-config.js';

export function registerProductTelegramAuth(app: FastifyInstance) {
  /**
   * Telegram Mini App 冷启换取 HttpOnly 会话 Cookie：
   * 直接走 requireTelegramAuth 强验 X-Init-Data（不走 requireProductAuth，允许覆盖 WebView 内旧号/失效 Cookie）。
   * 若已携带同一 TG 账号的有效 Cookie 则直接复用，避免无意义消耗 10 会话上限。
   */
  app.post(
    '/api/auth/telegram/miniapp-session',
    { bodyLimit: 256, preHandler: [requireTelegramAuth] },
    async (request, reply) => {
      if (!request.user || isProductSessionUser(request.user)) {
        return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      }
      const existingCookie = readSessionCookie(request);
      if (existingCookie) {
        const current = await readProductSession(existingCookie).catch(() => null);
        if (current && current.method === 'telegram' && current.id === request.user.id) {
          await renewSessionOnUse(request, reply, existingCookie, 'telegram');
          observation.emit('auth.telegram_miniapp.session', 'auth.product_session', {
            outcome: 'succeeded',
            stage: 'reused',
          });
          return ok<ProductSession>({
            userId: current.businessUserId,
            method: 'telegram',
            displayName: request.user.first_name,
            expiresAt: null,
            telegramUserId: String(request.user.id),
          });
        }
      }
      const dbUser = await getOrCreateDbUser(request.user);
      const issued = await issueTelegramMiniappSession(request.user.id, dbUser.created_at);
      reply.header('Set-Cookie', sessionCookie(issued.value));
      observation.emit('auth.telegram_miniapp.session', 'auth.product_session', {
        outcome: 'succeeded',
        stage: 'issued',
      });
      return ok<ProductSession>({
        userId: issued.userId,
        method: 'telegram',
        displayName: request.user.first_name,
        expiresAt: issued.expiresAt,
        telegramUserId: String(request.user.id),
      });
    }
  );
  app.post('/api/auth/telegram/start', { bodyLimit: 4_096 }, async (request, reply) => {
    const parsed = TelegramLoginStartSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send(fail('BAD_REQUEST', '登录返回地址无效'));
    const result = await startTelegramLogin(request.headers.origin ?? '', parsed.data.returnTo);
    reply.header('Set-Cookie', oidcCookie(result.binding));
    return ok<TelegramLoginStartData>({ authorizationUrl: result.authorizationUrl });
  });
  app.get('/api/auth/telegram/callback', async (request, reply) => {
    const started = performance.now();
    try {
      const query = request.query as { code?: unknown; state?: unknown };
      const result = await completeTelegramLogin(
        query.code,
        query.state,
        readProductCookie(request, OIDC_COOKIE)
      );
      reply.header('Set-Cookie', [sessionCookie(result.value), oidcCookie('', true)]);
      observation.emit('auth.oidc.callback', 'auth.telegram_oidc', {
        outcome: 'succeeded',
        duration_ms: Math.round(performance.now() - started),
      });
      return reply.code(303).redirect(result.redirect);
    } catch (error) {
      reply.header('Set-Cookie', oidcCookie('', true));
      observation.emit(
        'auth.oidc.callback',
        'auth.telegram_oidc',
        {
          outcome: 'rejected',
          error_code: error instanceof ProductAuthError ? error.code : 'INVALID_OIDC',
          duration_ms: Math.round(performance.now() - started),
          err: error,
        },
        'warn'
      );
      const origin = getProductAuthConfig().origins[0];
      if (origin)
        return reply
          .code(303)
          .redirect(new URL('/auth/login?error=telegram_login_failed', origin).toString());
      return reply.status(401).send(fail('INVALID_OIDC', 'Telegram 登录未完成，请重新打开登录页'));
    }
  });
}
