import { FastifyRequest, FastifyReply } from 'fastify';
import { createHmac, timingSafeEqual } from 'crypto';
import { config } from '../platform/config.js';
import { BACKEND_ERROR_STATUS, fail } from '@miniapp/shared';
import { observation } from '../platform/observability/runtime.js';
import { bindBusinessContext } from '../platform/observability/context.js';
import { resolveRequestClientSurface } from '../platform/observability/http-business.js';
import { bindBackendUserContext } from '../platform/observability/sentry.js';

export interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_premium?: boolean;
  added_to_attachment_menu?: boolean;
  allows_write_to_pm?: boolean;
  photo_url?: string;
}

/**
 * 校验 Telegram initData
 * @param initDataStr 来自 X-Init-Data header 的字符串
 * @returns 校验成功返回 TelegramUser 对象，失败抛出错误
 */
export function verifyTelegramInitData(initDataStr: string, allowMock = true): TelegramUser {
  // 仅在非 production 环境 + 显式开启时才 bypass
  if (allowMock && process.env.NODE_ENV !== 'production' && process.env.MOCK_AUTH === '1') {
    try {
      const urlParams = new URLSearchParams(initDataStr);
      return JSON.parse(decodeURIComponent(urlParams.get('user')!)) as TelegramUser;
    } catch (e) {
      // ignore, fallback to normal verification
    }
  }

  if (!config.telegramBotToken) {
    throw new Error('TELEGRAM_BOT_TOKEN is not configured');
  }

  const urlParams = new URLSearchParams(initDataStr);
  if (new Set(urlParams.keys()).size !== [...urlParams.keys()].length) {
    throw new Error('Duplicate Telegram fields');
  }
  const hash = urlParams.get('hash');

  if (!hash) {
    throw new Error('Missing hash in initData');
  }

  // Remove hash to prepare the data check string
  urlParams.delete('hash');

  // Sort parameters alphabetically
  const params: string[] = [];
  for (const [key, value] of urlParams.entries()) {
    params.push(`${key}=${value}`);
  }
  params.sort();

  const dataCheckString = params.join('\n');

  // Create secret key
  const secretKey = createHmac('sha256', 'WebAppData').update(config.telegramBotToken).digest();

  // Create signature
  const signature = createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  if (
    !/^[a-f0-9]{64}$/i.test(hash) ||
    !timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(hash, 'hex'))
  ) {
    throw new Error('Invalid Telegram signature');
  }

  // Check expiration (auth_date is in seconds)
  const authDate = Number(urlParams.get('auth_date'));
  const now = Math.floor(Date.now() / 1000);
  if (
    !Number.isSafeInteger(authDate) ||
    authDate <= 0 ||
    authDate > now + 30 ||
    now - authDate > 86400
  ) {
    throw new Error('Telegram authentication expired or invalid');
  }

  // Parse user info
  const userStr = urlParams.get('user');
  if (!userStr) {
    throw new Error('Missing user info in initData');
  }

  try {
    const user = JSON.parse(userStr) as TelegramUser;
    if (!Number.isSafeInteger(user.id) || user.id <= 0) throw new Error('Invalid Telegram user');
    return user;
  } catch (e) {
    throw new Error('Invalid user info format');
  }
}

/**
 * Fastify preHandler 钩子，用于需要鉴权的路由
 */
export async function requireTelegramAuth(request: FastifyRequest, reply: FastifyReply) {
  const initData = request.headers['x-init-data'];

  // 如果处于 Bypass 模式，并且没有提供 initData，则自动放行并注入默认测试用户
  if (
    process.env.NODE_ENV !== 'production' &&
    process.env.DEV_AUTH_BYPASS === '1' &&
    (!initData || typeof initData !== 'string')
  ) {
    request.log.debug({ event: 'auth.development_bypass' }, 'Development authentication bypass');
    request.user = { id: 99999, first_name: 'Dev', last_name: 'User', username: 'dev_bypass' };
    const surface = resolveRequestClientSurface(request);
    const clientSurface = surface === 'unknown' ? 'telegram' : surface;
    bindBusinessContext({
      telegram_user_id: String(request.user.id),
      auth_method: 'telegram_init_data',
      client_surface: clientSurface,
    });
    bindBackendUserContext({
      userId: String(request.user.id),
      authMethod: 'telegram_init_data',
      telegramUserId: String(request.user.id),
      clientSurface,
    });
    return;
  }

  if (!initData || typeof initData !== 'string') {
    return reply.status(401).send({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Missing or invalid X-Init-Data header' },
    });
  }

  if (
    !config.telegramBotToken &&
    !(process.env.NODE_ENV !== 'production' && process.env.MOCK_AUTH === '1')
  ) {
    observation.emit('auth.configuration_failed', 'auth.telegram', {
      outcome: 'failed',
      error_code: 'CONFIGURATION_ERROR',
    });
    return reply
      .status(BACKEND_ERROR_STATUS.CONFIGURATION_ERROR)
      .send(fail('CONFIGURATION_ERROR', 'Authentication service unavailable'));
  }
  try {
    const user = verifyTelegramInitData(initData);
    // 将 user 挂载到 request 上，需配合 type augmentation
    request.user = user;
    const surface = resolveRequestClientSurface(request);
    const clientSurface = surface === 'unknown' ? 'telegram' : surface;
    bindBusinessContext({
      telegram_user_id: String(user.id),
      auth_method: 'telegram_init_data',
      client_surface: clientSurface,
    });
    bindBackendUserContext({
      userId: String(user.id),
      authMethod: 'telegram_init_data',
      telegramUserId: String(user.id),
      clientSurface,
    });
  } catch (error) {
    request.log.warn({ err: error }, 'Telegram auth failed');
    return reply.status(401).send({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Unauthorized' },
    });
  }
}

/** Public character details may be anonymous; private/session details reuse normal Telegram identity. */
export async function optionalTelegramAuth(request: FastifyRequest, reply: FastifyReply) {
  if (
    request.headers['x-init-data'] ||
    (process.env.NODE_ENV !== 'production' && process.env.DEV_AUTH_BYPASS === '1')
  ) {
    await requireTelegramAuth(request, reply);
  }
}
