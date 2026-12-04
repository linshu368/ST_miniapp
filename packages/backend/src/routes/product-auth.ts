import type { FastifyInstance } from 'fastify';
import {
  EmailAddressSchema,
  EmailCodeRequestSchema,
  EmailCredentialsSchema,
  EmailRegistrationSchema,
  EmailRecoverySchema,
  EmailVerificationSchema,
  fail,
  ok,
  type ProductSession,
} from '@miniapp/shared';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth, readSessionCookie } from '../middleware/product-auth.js';
import { isEmailUser, ProductAuthError } from '../features/product-auth/types.js';
import { requireEmailEnabled, sessionCookie } from '../features/product-auth/settings.js';
import {
  loginEmail,
  completeEmailRegistration,
  recoverEmail,
  registerEmail,
  sendEmailCode,
  verifyEmail,
} from '../features/product-auth/email.js';
import { revokeSession } from '../features/product-auth/repository.js';
import { clearRejectedSession, renewSessionOnUse } from '../features/product-auth/renewal.js';
import { getProductAuthConfig } from '../platform/runtime-config.js';
import { registerProductTelegramAuth } from './product-telegram-auth.js';
import { oidcConfig } from '../features/product-auth/oidc.js';
import { registerProductAuthLimits } from '../features/product-auth/limits.js';
import { requestEmailCode } from '../features/product-auth/email-codes.js';
import { registerEmailSigninRoutes } from './product-auth-signin.js';

const CODE_TYPES = { register: 'signup', signin: 'signin', recovery: 'recovery' } as const;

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
  // @frontend-ready: true
  const sessionOptions = { preHandler: [requireProductAuth], onSend: clearRejectedSession };
  app.get('/api/auth/session', sessionOptions, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', '请登录'));
    const user = await getOrCreateDbUser(request.user);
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
    const session = await loginEmail(parsed.data);
    reply.header('Set-Cookie', sessionCookie(session.value));
    return ok<ProductSession>({
      userId: session.userId,
      method: 'email',
      displayName: '你',
      expiresAt: session.expiresAt,
    });
  });
  // @frontend-ready: true
  app.post('/api/auth/email/register', { bodyLimit: 2_048 }, async (request, reply) => {
    requireEmailEnabled();
    const parsed = EmailCredentialsSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.status(400).send(fail('BAD_REQUEST', '请输入有效邮箱和至少 6 位密码'));
    await registerEmail(parsed.data);
    return ok({ confirmed: true });
  });
  // @frontend-ready: true
  app.post('/api/auth/email/code', { bodyLimit: 2_048 }, async (request, reply) => {
    requireEmailEnabled();
    const parsed = EmailCodeRequestSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.status(400).send(fail('BAD_REQUEST', '请检查邮箱和验证码用途'));
    return ok(await requestEmailCode(parsed.data.email, CODE_TYPES[parsed.data.purpose]));
  });
  registerEmailSigninRoutes(app);
  // @frontend-ready: true
  app.post('/api/auth/email/register/confirm', { bodyLimit: 2_048 }, async (request, reply) => {
    requireEmailEnabled();
    const parsed = EmailRegistrationSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.status(400).send(fail('BAD_REQUEST', '请检查邮箱、密码和验证码'));
    await completeEmailRegistration(parsed.data);
    return ok({ confirmed: true });
  });
  for (const action of ['resend', 'recovery/start'] as const) {
    // @frontend-ready: true
    app.post(`/api/auth/email/${action}`, { bodyLimit: 2_048 }, async (request, reply) => {
      requireEmailEnabled();
      const parsed = EmailAddressSchema.safeParse(request.body);
      if (!parsed.success) return reply.status(400).send(fail('BAD_REQUEST', '请输入有效邮箱'));
      await sendEmailCode(parsed.data.email, action === 'resend' ? 'signup' : 'recovery');
      return ok({ confirmed: true });
    });
  }
  // @frontend-ready: true
  app.post('/api/auth/email/verify', { bodyLimit: 2_048 }, async (request, reply) => {
    requireEmailEnabled();
    const parsed = EmailVerificationSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.status(400).send(fail('BAD_REQUEST', '请输入邮箱和邮件验证码'));
    await verifyEmail(parsed.data);
    return ok({ confirmed: true });
  });
  // @frontend-ready: true
  app.post('/api/auth/email/recovery/confirm', { bodyLimit: 2_048 }, async (request, reply) => {
    requireEmailEnabled();
    const parsed = EmailRecoverySchema.safeParse(request.body);
    if (!parsed.success)
      return reply.status(400).send(fail('BAD_REQUEST', '请检查邮箱、验证码和新密码'));
    await recoverEmail(parsed.data);
    reply.header('Set-Cookie', sessionCookie('', true));
    return ok({ confirmed: true });
  });
}
