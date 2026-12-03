import { getProductAuthConfig } from '../../platform/runtime-config.js';
import { ProductAuthError } from './types.js';

export const SESSION_COOKIE = '__Host-st_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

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

export function sessionCookie(value: string, clear = false): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${clear ? 0 : SESSION_TTL_SECONDS}`;
}
