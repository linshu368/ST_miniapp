import type { FastifyInstance } from 'fastify';
import {
  EmailPasswordSetSchema,
  EmailSigninSchema,
  fail,
  ok,
  type ProductSession,
} from '@miniapp/shared';
import { readSessionCookie, requireProductAuth } from '../middleware/product-auth.js';
import { isEmailUser } from '../features/product-auth/types.js';
import { requireEmailEnabled, sessionCookie } from '../features/product-auth/settings.js';
import { setEmailPassword, signInWithEmailCode } from '../features/product-auth/email-signin.js';

/** 邮箱验证码登录与 App 内设密码；在 productAuthRoutes 作用域内注册，共用其限频与错误处理。 */
export function registerEmailSigninRoutes(app: FastifyInstance) {
  // @frontend-ready: true — 邮箱 + 验证码直接登录，新邮箱即注册
  app.post('/api/auth/email/signin', { bodyLimit: 2_048 }, async (request, reply) => {
    requireEmailEnabled();
    const parsed = EmailSigninSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.status(400).send(fail('BAD_REQUEST', '请输入邮箱和邮件里的验证码'));
    // 带上本机游客 Cookie：新邮箱直接认领游客身份，已有账号把游客的对话搬过去。
    const session = await signInWithEmailCode(parsed.data, readSessionCookie(request));
    reply.header('Set-Cookie', sessionCookie(session.value));
    return ok<ProductSession>({
      userId: session.userId,
      method: 'email',
      displayName: '你',
      expiresAt: session.expiresAt,
    });
  });
  // @frontend-ready: true — 已登录邮箱账号设置/修改密码，本机重签会话
  app.post(
    '/api/auth/email/password',
    { bodyLimit: 2_048, preHandler: [requireProductAuth] },
    async (request, reply) => {
      requireEmailEnabled();
      if (!request.user || !isEmailUser(request.user))
        return reply.status(403).send(fail('FORBIDDEN', '只有邮箱账号可以设置密码'));
      const parsed = EmailPasswordSetSchema.safeParse(request.body);
      if (!parsed.success)
        return reply.status(400).send(fail('BAD_REQUEST', '密码至少 6 位，要同时有字母和数字'));
      const session = await setEmailPassword(request.user.authSubject, parsed.data.password);
      reply.header('Set-Cookie', sessionCookie(session.value));
      return ok({ confirmed: true });
    }
  );
}
