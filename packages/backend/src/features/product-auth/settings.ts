import { getProductAuthConfig } from '../../platform/runtime-config.js';
import { ProductAuthError } from './types.js';

export const SESSION_COOKIE = '__Host-st_session';
/** 30 天不用才过期；打开 App 时顺延（见 renewal.ts），同一次登录最长一年由数据库封顶。 */
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

export function requireEmailEnabled(): void {
  if (!getProductAuthConfig().emailEnabled)
    throw new ProductAuthError(503, 'AUTH_NOT_ENABLED', '邮箱登录暂未开放');
}

export function emailRedirectUrl(): string {
  const config = getProductAuthConfig();
  // The provider's project-wide Site URL may still belong to local development or Admin.
  if (!config.webOrigin || !config.origins.includes(config.webOrigin))
    throw new ProductAuthError(503, 'AUTH_NOT_ENABLED', '邮箱验证跳转地址未配置，请联系支持');
  return `${config.webOrigin}/`;
}

export function assertProductOrigin(origin: string | undefined): void {
  const configured = getProductAuthConfig().origins;
  if (!origin || !configured.includes(origin))
    throw new ProductAuthError(403, 'FORBIDDEN', '请从本站登录后重试');
}

export function sessionCookie(
  value: string,
  clear = false,
  maxAgeSeconds = SESSION_TTL_SECONDS
): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${clear ? 0 : maxAgeSeconds}`;
}
