import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { getProductAuthConfig } from '../../platform/runtime-config.js';
import { clientFetch } from '../../platform/observability/fetch.js';
import { authRpc, digestSession } from './repository.js';
import { SESSION_TTL_SECONDS } from './settings.js';
import { ProductAuthError } from './types.js';
import { verifiedTelegramId } from './oidc-token.js';
import { observation } from '../../platform/observability/runtime.js';
import { currentOriginSurface } from '../../platform/observability/context.js';

const fetch = clientFetch('auth.oidc.token', 'telegram');
export const OIDC_COOKIE = '__Host-st_oidc';

export function oidcConfig() {
  const config = getProductAuthConfig();
  let callback: URL;
  try {
    callback = new URL(config.telegramCallback);
  } catch {
    return null;
  }
  if (
    !config.telegramEnabled ||
    !/^\d{1,20}$/.test(config.telegramClientId) ||
    !config.telegramClientSecret ||
    !/^[A-Za-z0-9_-]{43}$/.test(config.stateKey) ||
    callback.protocol !== 'https:' ||
    callback.username ||
    callback.password ||
    callback.search ||
    callback.hash ||
    callback.pathname !== '/api/auth/telegram/callback' ||
    !config.origins.length
  )
    return null;
  return config;
}

function requireConfig() {
  const config = oidcConfig();
  if (!config) throw new ProductAuthError(503, 'AUTH_NOT_ENABLED', 'Telegram 网页登录暂未开放');
  return config;
}

export function safeReturnPath(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length > 2_048 ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    /[\\\u0000-\u0020]/.test(value)
  )
    return '/characters';
  const url = new URL(value, 'https://app.invalid');
  return url.origin === 'https://app.invalid' &&
    !url.hash &&
    /^\/(characters|creators|chats|chat|watch|dramas|create|creation|profile|vip|wishes)(\/|$)/.test(
      url.pathname
    )
    ? url.pathname + url.search
    : '/characters';
}

function seal(verifier: string, key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64url'), iv);
  const ciphertext = Buffer.concat([cipher.update(verifier, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64url')).join('.');
}

function unseal(value: string, key: string): string {
  const parts = value.split('.');
  if (parts.length !== 3) throw new Error('Invalid stored OIDC transaction');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(key, 'base64url'),
    Buffer.from(parts[0]!, 'base64url')
  );
  decipher.setAuthTag(Buffer.from(parts[1]!, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(parts[2]!, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

export function oidcCookie(value: string, clear = false) {
  return `${OIDC_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${clear ? 0 : 300}`;
}

export async function startTelegramLogin(origin: string, returnTo: unknown) {
  const config = requireConfig();
  if (!config.origins.includes(origin)) throw new ProductAuthError(403, 'FORBIDDEN', '来源无效');
  const state = randomBytes(32).toString('base64url');
  const binding = randomBytes(32).toString('base64url');
  const nonce = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  await authRpc('create_auth_login_state', {
    p_state: digestSession(state),
    p_binding: digestSession(binding),
    p_nonce: digestSession(nonce),
    p_verifier: seal(verifier, config.stateKey),
    p_return_path: safeReturnPath(returnTo),
    p_origin: origin,
  });
  const url = new URL('https://oauth.telegram.org/auth');
  const parameters = {
    client_id: config.telegramClientId,
    redirect_uri: config.telegramCallback,
    response_type: 'code',
    scope: 'openid profile',
    state,
    nonce,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  };
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);
  return { binding, authorizationUrl: url.toString() };
}

export async function completeTelegramLogin(
  code: unknown,
  state: unknown,
  binding: string | undefined
) {
  const config = requireConfig();
  if (
    typeof code !== 'string' ||
    !code ||
    code.length > 4_096 ||
    typeof state !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(state) ||
    !binding ||
    !/^[A-Za-z0-9_-]{43}$/.test(binding)
  )
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录流程已失效，请重试');
  const rows = await authRpc<
    Array<{
      verifier_ciphertext: string;
      nonce_digest: string;
      return_path: string;
      web_origin: string;
    }>
  >('claim_auth_login_state', { p_state: digestSession(state), p_binding: digestSession(binding) });
  const transaction = rows[0];
  if (!transaction || !config.origins.includes(transaction.web_origin))
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录流程已失效，请重试');
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: config.telegramClientId,
    redirect_uri: config.telegramCallback,
    code_verifier: unseal(transaction.verifier_ciphertext, config.stateKey),
  });
  // Authorization codes are single use. An unknown response is never retried.
  const response = await fetch('https://oauth.telegram.org/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${Buffer.from(`${config.telegramClientId}:${config.telegramClientSecret}`).toString('base64')}`,
    },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
  });
  const text = await response.text();
  if (!response.ok || text.length > 32_768)
    throw new ProductAuthError(401, 'INVALID_OIDC_TOKEN_RESPONSE', 'Telegram 登录未完成，请重试');
  const result: unknown = JSON.parse(text);
  if (
    !result ||
    typeof result !== 'object' ||
    !('id_token' in result) ||
    typeof result.id_token !== 'string'
  )
    throw new ProductAuthError(401, 'INVALID_OIDC_TOKEN_MISSING', 'Telegram 登录验证失败');
  const id = await verifiedTelegramId(
    result.id_token,
    config.telegramClientId,
    transaction.nonce_digest
  );
  const value = randomBytes(32).toString('base64url');
  const userId = await authRpc<string>('issue_telegram_session', {
    p_telegram_id: String(id),
    p_digest: digestSession(value),
    p_expires_at: new Date(Date.now() + SESSION_TTL_SECONDS * 1_000).toISOString(),
    p_origin_surface: currentOriginSurface('web'),
  });
  if (!userId) throw new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', '账号暂时不可用');
  observation.emit('auth.session.issued', 'auth.product_session', {
    outcome: 'succeeded',
    method: 'telegram',
  });
  return {
    value,
    redirect: new URL(safeReturnPath(transaction.return_path), transaction.web_origin).toString(),
  };
}
