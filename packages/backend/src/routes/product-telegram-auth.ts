import type { FastifyInstance } from 'fastify';
import { fail, ok, TelegramLoginStartSchema, type TelegramLoginStartData } from '@miniapp/shared';
import { readProductCookie } from '../middleware/product-auth.js';
import { sessionCookie } from '../features/product-auth/settings.js';
import {
  completeTelegramLogin,
  oidcCookie,
  OIDC_COOKIE,
  startTelegramLogin,
} from '../features/product-auth/oidc.js';
import { ProductAuthError } from '../features/product-auth/types.js';
import { observation } from '../platform/observability/runtime.js';
import { getProductAuthConfig } from '../platform/runtime-config.js';

export function registerProductTelegramAuth(app: FastifyInstance) {
  // @frontend-ready: true
  app.post('/api/auth/telegram/start', { bodyLimit: 4_096 }, async (request, reply) => {
    const parsed = TelegramLoginStartSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send(fail('BAD_REQUEST', '登录返回地址无效'));
    const result = await startTelegramLogin(request.headers.origin ?? '', parsed.data.returnTo);
    reply.header('Set-Cookie', oidcCookie(result.binding));
    return ok<TelegramLoginStartData>({ authorizationUrl: result.authorizationUrl });
  });
  // @frontend-ready: true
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
