import type { FastifyReply, FastifyRequest } from 'fastify';
import { renewProductSession } from './repository.js';
import { sessionCookie } from './settings.js';

/**
 * 打开 App 时顺延 Web 登录，浏览器 Cookie 跟着库里返回的到期时间走（一年封顶时不会比库里活得久）。
 * 续期失败不影响这次登录检查：只记日志，下次打开再试。
 */
export async function renewSessionOnUse(
  request: FastifyRequest,
  reply: FastifyReply,
  cookie: string | undefined,
  method: 'email' | 'telegram'
): Promise<void> {
  // Telegram 小程序走 initData，没有产品 Cookie。
  if (!cookie) return;
  try {
    const expiresAt = await renewProductSession(cookie, method);
    if (!expiresAt) return;
    const maxAge = Math.floor((Date.parse(expiresAt) - Date.now()) / 1_000);
    if (maxAge > 0) reply.header('Set-Cookie', sessionCookie(cookie, false, maxAge));
  } catch (err) {
    request.log.warn({ event: 'auth.session.renew_failed', err }, 'Product session renewal failed');
  }
}
