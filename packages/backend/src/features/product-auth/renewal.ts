import type { FastifyReply, FastifyRequest } from 'fastify';
import { renewProductSession } from './repository.js';
import { SESSION_COOKIE, sessionCookie } from './settings.js';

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

/**
 * 会话检查被拒（Cookie 已过期、被撤销或格式不对）时顺手清掉这个 Cookie。
 * 否则浏览器一直带着坏 Cookie，游客能看的公开接口也会全部 401，Web 游客模式就看不了内容。
 * 只挂在 GET /api/auth/session：每次打开页面第一个请求就是它，其他接口不清，避免和别的标签页刚登录的新 Cookie 抢写。
 */
export async function clearRejectedSession(
  request: FastifyRequest,
  reply: FastifyReply,
  payload: unknown
): Promise<unknown> {
  if (
    reply.statusCode === 401 &&
    !request.headers['x-init-data'] &&
    request.headers.cookie?.includes(`${SESSION_COOKIE}=`)
  )
    reply.header('Set-Cookie', sessionCookie('', true));
  return payload;
}
