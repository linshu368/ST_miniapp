import type { FastifyReply, FastifyRequest } from 'fastify';
import { fail, type AuthMethod } from '@miniapp/shared';
import { optionalTelegramAuth, requireTelegramAuth } from './auth.js';
import { ProductAuthError } from '../features/product-auth/types.js';
import { bindBusinessContext } from '../platform/observability/context.js';
import { resolveRequestClientSurface } from '../platform/observability/http-business.js';
import { bindBackendUserContext } from '../platform/observability/sentry.js';

const SESSION_COOKIE = '__Host-st_session';

export function readSessionCookie(request: FastifyRequest): string | undefined {
  return readProductCookie(request, SESSION_COOKIE);
}

export function readProductCookie(request: FastifyRequest, name: string): string | undefined {
  const cookies = (request.headers.cookie ?? '')
    .split(';')
    .map((value) => value.trim())
    .filter((value) => value.startsWith(`${name}=`));
  if (cookies.length !== 1) return undefined;
  const value = cookies[0]!.slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

export async function requireProductAuth(request: FastifyRequest, reply: FastifyReply) {
  const cookie = readSessionCookie(request);
  if (request.headers['x-init-data']) {
    if (request.headers.cookie?.includes(`${SESSION_COOKIE}=`))
      return reply.status(400).send(fail('BAD_REQUEST', 'Mixed credentials are not allowed'));
    return requireTelegramAuth(request, reply);
  }
  if (!cookie) {
    if (request.headers.cookie?.includes(`${SESSION_COOKIE}=`))
      return reply.status(401).send(fail('UNAUTHORIZED', '请重新登录'));
    return requireTelegramAuth(request, reply);
  }
  reply.header('Cache-Control', 'private, no-store');
  try {
    const [{ assertProductOrigin }, { readProductSession }] = await Promise.all([
      import('../features/product-auth/settings.js'),
      import('../features/product-auth/repository.js'),
    ]);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method))
      assertProductOrigin(request.headers.origin);
    const user = await readProductSession(cookie);
    if (!user) return reply.status(401).send(fail('UNAUTHORIZED', '请重新登录'));
    request.user = user;
    const authMethod: AuthMethod = user.method === 'email' ? 'email' : 'telegram_oidc';
    const telegramUserId = user.method === 'telegram' && user.id > 0 ? String(user.id) : undefined;
    const surface = resolveRequestClientSurface(request);
    const clientSurface = surface === 'unknown' ? 'web' : surface;
    bindBusinessContext({
      user_id: user.businessUserId,
      auth_method: authMethod,
      client_surface: clientSurface,
      ...(telegramUserId ? { telegram_user_id: telegramUserId } : {}),
    });
    bindBackendUserContext({
      userId: user.businessUserId,
      authMethod,
      clientSurface,
      ...(telegramUserId ? { telegramUserId } : {}),
    });
  } catch (error) {
    if (!(error instanceof ProductAuthError)) throw error;
    return reply.status(error.status).send(fail(error.code, error.message));
  }
}

/** Telegram evidence endpoints also accept an OIDC session, but never an email identity. */
export async function requireTelegramIdentity(request: FastifyRequest, reply: FastifyReply) {
  await requireProductAuth(request, reply);
  if (reply.sent || !request.user) return;
  if ('method' in request.user && request.user.method === 'email')
    return reply
      .status(403)
      .send(fail('TELEGRAM_IDENTITY_REQUIRED', '此功能需要 Telegram 账号，请切换账号后再试'));
}

export async function optionalProductAuth(request: FastifyRequest, reply: FastifyReply) {
  if (request.headers['x-init-data'] || request.headers.cookie?.includes(`${SESSION_COOKIE}=`))
    return requireProductAuth(request, reply);
  // Reuse the original development-only bypass, including its production fence.
  return optionalTelegramAuth(request, reply);
}
