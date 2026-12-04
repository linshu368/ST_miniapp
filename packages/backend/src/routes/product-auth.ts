import type { FastifyInstance } from 'fastify';
import {
  EmailCodeRequestSchema,
  EmailCredentialsSchema,
  fail,
  ok,
  type ProductSession,
} from '@miniapp/shared';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth, readSessionCookie } from '../middleware/product-auth.js';
import { isEmailUser, isGuestUser, ProductAuthError } from '../features/product-auth/types.js';
import { requireEmailEnabled, sessionCookie } from '../features/product-auth/settings.js';
import { loginEmail } from '../features/product-auth/email.js';
import { revokeSession } from '../features/product-auth/repository.js';
import { clearRejectedSession, renewSessionOnUse } from '../features/product-auth/renewal.js';
import { getProductAuthConfig } from '../platform/runtime-config.js';
import { registerProductTelegramAuth } from './product-telegram-auth.js';
import { oidcConfig } from '../features/product-auth/oidc.js';
import { registerProductAuthLimits } from '../features/product-auth/limits.js';
import { requestEmailCode } from '../features/product-auth/email-codes.js';
import { registerEmailSigninRoutes } from './product-auth-signin.js';
import { registerGuestSessionRoute } from './product-auth-guest.js';
import { readGuestChatUsage } from '../features/conversations/guest-limit.js';

export default async function productAuthRoutes(app: FastifyInstance) {
  registerProductAuthLimits(app);
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ProductAuthError) {
      if (error.status === 429) reply.header('Retry-After', '60');
      return reply.status(error.status).send(fail(error.code, error.message));
    }
    const status =
      error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number'
        ? error.statusCode
        : 0;
    if ([400, 413, 415].includes(status))
      return reply.status(status).send(fail('BAD_REQUEST', '登录请求格式或大小无效'));
    request.log.warn(
      { event: 'auth.email.failed', error_code: 'AUTH_DEPENDENCY_UNAVAILABLE' },
      'Product authentication failed'
    );
    return reply.status(503).send(fail('AUTH_DEPENDENCY_UNAVAILABLE', '认证服务暂时不可用'));
  });
  // @frontend-ready: true
  app.get('/api/auth/capabilities', async () =>
    ok({ email: getProductAuthConfig().emailEnabled, telegram: Boolean(oidcConfig()) })
  );
  registerProductTelegramAuth(app);
  registerGuestSessionRoute(app);
  // @frontend-ready: true
  const sessionOptions = {
    preHandler: [requireProductAuth],
    onSend: clearRejectedSession,
    config: { guestChat: true },
  };
  app.get('/api/auth/session', sessionOptions, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', '请登录'));
    const user = await getOrCreateDbUser(request.user);
    // 游客不续期：30 天没注册就让临时身份自然过期。
    if (isGuestUser(request.user))
      return ok<ProductSession>({
        userId: user.id,
        method: 'guest',
        displayName: '游客',
        expiresAt: null,
        guestChat: await readGuestChatUsage(user.id),
      });
    const method = isEmailUser(request.user) ? 'email' : 'telegram';
    await renewSessionOnUse(request, reply, readSessionCookie(request), method);
    return ok<ProductSession>({
      userId: user.id,
      method,
      displayName: isEmailUser(request.user) ? '你' : request.user.first_name,
      expiresAt: null,
    });
  });
  // @frontend-ready: true
  app.post('/api/auth/logout', async (request, reply) => {
    const cookie = readSessionCookie(request);
    if (cookie) await revokeSession(cookie);
    reply.header('Set-Cookie', sessionCookie('', true));
    return ok({ confirmed: true });
  });
  // @frontend-ready: true
  app.post('/api/auth/email/login', { bodyLimit: 2_048 }, async (request, reply) => {
    requireEmailEnabled();
    const parsed = EmailCredentialsSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send(fail('BAD_REQUEST', '请输入有效邮箱和密码'));
    const session = await loginEmail(parsed.data, readSessionCookie(request));
    reply.header('Set-Cookie', sessionCookie(session.value));
    return ok<ProductSession>({
      userId: session.userId,
      method: 'email',
      displayName: '你',
      expiresAt: session.expiresAt,
    });
  });
  // @frontend-ready: true
  app.post('/api/auth/email/code', { bodyLimit: 2_048 }, async (request, reply) => {
    requireEmailEnabled();
    const parsed = EmailCodeRequestSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send(fail('BAD_REQUEST', '请输入有效邮箱'));
    return ok(await requestEmailCode(parsed.data.email));
  });
  registerEmailSigninRoutes(app);
}
