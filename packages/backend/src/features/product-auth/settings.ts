import { config } from '../../platform/config.js';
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

/**
 * Telegram Mini App 换取 Cookie 专用来源校验：允许前端白名单（FRONTEND_URL / FRONTEND_ALLOWED_ORIGINS）
 * 与产品认证白名单（WEB_AUTH_ORIGINS）；与全局 CORS 叠加形成纵深防御，避免漏配 WEB_AUTH_ORIGINS 误拒 Mini App。
 */
export function assertMiniappSessionOrigin(origin: string | undefined): void {
  if (!origin) throw new ProductAuthError(403, 'FORBIDDEN', '请从本站登录后重试');
  const allowed = new Set(
    [config.frontendUrl, ...config.frontendAllowedOrigins, ...getProductAuthConfig().origins]
      .map((value) => value.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
  if (allowed.has(origin)) return;
  if (config.nodeEnv !== 'production') {
    try {
      const url = new URL(origin);
      if (
        origin === url.origin &&
        ((url.protocol === 'https:' && url.hostname.endsWith('.vercel.app')) ||
          (url.protocol === 'http:' && url.hostname === 'localhost'))
      )
        return;
    } catch {
      /* Reject malformed origin below. */
    }
  }
  throw new ProductAuthError(403, 'FORBIDDEN', '请从本站登录后重试');
}

export function sessionCookie(
  value: string,
  clear = false,
  maxAgeSeconds = SESSION_TTL_SECONDS
): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${clear ? 0 : maxAgeSeconds}`;
}
