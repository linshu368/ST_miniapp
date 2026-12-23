import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { ProductSession } from '@miniapp/shared';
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
export const OIDC_HANDOFF_COOKIE = '__Host-st_oidc_handoff';
export const OIDC_MODE_COOKIE = '__Host-st_oidc_mode';

const BASE64URL_43_RE = /^[A-Za-z0-9_-]{43}$/;
const HEX_64_RE = /^[a-f0-9]{64}$/;
const TELEGRAM_ID_RE = /^[1-9]\d{0,15}$/;
const HANDOFF_TTL_MS = 300_000;

const BridgeTicketSchema = z
  .object({
    v: z.literal(1),
    hid: z.string().regex(BASE64URL_43_RE),
    hbd: z.string().regex(BASE64URL_43_RE),
    rp: z.string().max(2_048),
    org: z.string().max(256),
    exp: z.number().int(),
  })
  .strict();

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
    !BASE64URL_43_RE.test(config.stateKey) ||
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
    /^\/(characters|creators|chats|chat|watch|dramas|novels|create|creation|profile|vip|wishes)(\/|$)/.test(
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

function buildTelegramAuthorizeUrl(
  config: NonNullable<ReturnType<typeof oidcConfig>>,
  state: string,
  nonce: string,
  verifier: string
): string {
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
  return url.toString();
}

function parseStoredVerifier(plaintext: string):
  | { kind: 'redirect'; verifier: string }
  | {
      kind: 'handoff';
      verifier: string;
      handoffId: string;
      handoffBindingDigestHex: string;
    } {
  if (!plaintext.startsWith('H1:')) {
    return { kind: 'redirect', verifier: plaintext };
  }
  const parts = plaintext.split(':');
  if (parts.length !== 4) {
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录流程已失效，请重试');
  }
  const [, verifier, handoffId, hbdBase64Url] = parts;
  if (
    !verifier ||
    !BASE64URL_43_RE.test(verifier) ||
    !handoffId ||
    !BASE64URL_43_RE.test(handoffId) ||
    !hbdBase64Url ||
    !BASE64URL_43_RE.test(hbdBase64Url)
  ) {
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录流程已失效，请重试');
  }
  const handoffBindingDigestHex = Buffer.from(hbdBase64Url, 'base64url').toString('hex');
  if (!HEX_64_RE.test(handoffBindingDigestHex)) {
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录流程已失效，请重试');
  }
  return { kind: 'handoff', verifier, handoffId, handoffBindingDigestHex };
}

export function oidcCookie(value: string, clear = false) {
  return `${OIDC_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${clear ? 0 : 300}`;
}

/** Android App 主 WebView 独占的交接绑定 Cookie，与授权容器侧 __Host-st_oidc 拆名以防同域同进程 WebView 相互覆盖。 */
export function oidcHandoffCookie(value: string, clear = false) {
  return `${OIDC_HANDOFF_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${clear ? 0 : 300}`;
}

export function oidcModeCookie(clear = false) {
  return `${OIDC_MODE_COOKIE}=${clear ? '' : 'handoff'}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${clear ? 0 : 300}`;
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
  return { binding, authorizationUrl: buildTelegramAuthorizeUrl(config, state, nonce, verifier) };
}

/**
 * Android App 交接起点：
 * 在 App WebView 侧保留高熵 handoffSecret（仅存 HttpOnly __Host-st_oidc，绝不进 URL），
 * 将其 SHA-256 摘要密封进桥接票据并指向 WEB_TELEGRAM_CALLBACK_URL 同源的 /bridge，
 * 确保浏览器侧 OIDC 起点与回调始终同源，彻底规避 WebView/浏览器及跨域名 Cookie 隔离。
 */
export function startTelegramHandoff(origin: string, returnTo: unknown) {
  const config = requireConfig();
  if (!config.origins.includes(origin)) throw new ProductAuthError(403, 'FORBIDDEN', '来源无效');
  const handoffId = randomBytes(32).toString('base64url');
  const handoffSecret = randomBytes(32).toString('base64url');
  const hbd = createHash('sha256').update(handoffSecret).digest('base64url');
  const ticket = seal(
    JSON.stringify({
      v: 1,
      hid: handoffId,
      hbd,
      rp: safeReturnPath(returnTo),
      org: origin,
      exp: Date.now() + HANDOFF_TTL_MS,
    }),
    config.stateKey
  );
  const bridgeUrl = new URL('/api/auth/telegram/bridge', new URL(config.telegramCallback).origin);
  bridgeUrl.searchParams.set('t', ticket);
  return {
    binding: handoffSecret,
    authorizationUrl: bridgeUrl.toString(),
    handoffId,
  };
}

/** 外部浏览器访问 /api/auth/telegram/bridge：校验签名票据并在回调同源发起真实 OIDC 事务。 */
export async function startTelegramBridgeFromTicket(ticket: unknown) {
  const config = requireConfig();
  if (typeof ticket !== 'string' || ticket.length < 30 || ticket.length > 4_096) {
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录链接已失效，请返回 APP 重试');
  }
  let raw: unknown;
  try {
    raw = JSON.parse(unseal(ticket, config.stateKey));
  } catch {
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录链接已失效，请返回 APP 重试');
  }
  const parsed = BridgeTicketSchema.safeParse(raw);
  if (
    !parsed.success ||
    parsed.data.exp <= Date.now() ||
    !config.origins.includes(parsed.data.org)
  ) {
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录链接已过期，请返回 APP 重试');
  }

  const state = randomBytes(32).toString('base64url');
  const binding = randomBytes(32).toString('base64url');
  const nonce = randomBytes(32).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  // 打包长度固定 134B，AES-256-GCM 密封后 219 字符，满足 app_core.auth_login_states CHECK(30..256)。
  const packedVerifier = `H1:${verifier}:${parsed.data.hid}:${parsed.data.hbd}`;
  await authRpc('create_auth_login_state', {
    p_state: digestSession(state),
    p_binding: digestSession(binding),
    p_nonce: digestSession(nonce),
    p_verifier: seal(packedVerifier, config.stateKey),
    p_return_path: safeReturnPath(parsed.data.rp),
    p_origin: parsed.data.org,
  });
  return {
    binding,
    authorizationUrl: buildTelegramAuthorizeUrl(config, state, nonce, verifier),
  };
}

export type CompleteTelegramLoginResult =
  | { kind: 'redirect'; value: string; redirect: string }
  | { kind: 'handoff' };

export async function completeTelegramLogin(
  code: unknown,
  state: unknown,
  binding: string | undefined
): Promise<CompleteTelegramLoginResult> {
  const config = requireConfig();
  if (
    typeof code !== 'string' ||
    !code ||
    code.length > 4_096 ||
    typeof state !== 'string' ||
    !BASE64URL_43_RE.test(state) ||
    !binding ||
    !BASE64URL_43_RE.test(binding)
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
  let storedVerifier: ReturnType<typeof parseStoredVerifier>;
  try {
    storedVerifier = parseStoredVerifier(unseal(transaction.verifier_ciphertext, config.stateKey));
  } catch (error) {
    if (error instanceof ProductAuthError) throw error;
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录流程已失效，请重试');
  }
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: config.telegramClientId,
    redirect_uri: config.telegramCallback,
    code_verifier: storedVerifier.verifier,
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
  if (storedVerifier.kind === 'handoff') {
    await authRpc('create_auth_login_state', {
      p_state: digestSession(`handoff:${storedVerifier.handoffId}`),
      p_binding: storedVerifier.handoffBindingDigestHex,
      p_nonce: digestSession(`handoff-done:${storedVerifier.handoffId}`),
      p_verifier: seal(`T1:${id}`, config.stateKey),
      p_return_path: safeReturnPath(transaction.return_path),
      p_origin: transaction.web_origin,
    });
    return { kind: 'handoff' };
  }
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
    kind: 'redirect',
    value,
    redirect: new URL(safeReturnPath(transaction.return_path), transaction.web_origin).toString(),
  };
}

export type ExchangeTelegramHandoffResult =
  | { status: 'pending' }
  | {
      status: 'completed';
      value: string;
      session: ProductSession;
      returnTo: string;
    };

/**
 * Android App 切回前台后使用 WebView 独占的 __Host-st_oidc Cookie 原子认领完成态，
 * 并在 api.themijing.com 上直接签发 30 天 __Host-st_session。
 */
export async function exchangeTelegramHandoff(
  handoffId: string,
  binding: string | undefined
): Promise<ExchangeTelegramHandoffResult> {
  const config = requireConfig();
  if (!BASE64URL_43_RE.test(handoffId) || !binding || !BASE64URL_43_RE.test(binding)) {
    throw new ProductAuthError(
      401,
      'INVALID_OIDC_STATE',
      '登录流程已失效，请重新使用 Telegram 登录'
    );
  }
  const rows = await authRpc<
    Array<{
      verifier_ciphertext: string;
      nonce_digest: string;
      return_path: string;
      web_origin: string;
    }>
  >('claim_auth_login_state', {
    p_state: digestSession(`handoff:${handoffId}`),
    p_binding: digestSession(binding),
  });
  const row = rows[0];
  if (!row) return { status: 'pending' };
  if (!config.origins.includes(row.web_origin)) {
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录流程已失效，请重试');
  }
  let plaintext: string;
  try {
    plaintext = unseal(row.verifier_ciphertext, config.stateKey);
  } catch {
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录流程已失效，请重试');
  }
  if (!plaintext.startsWith('T1:')) {
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录流程已失效，请重试');
  }
  const telegramIdText = plaintext.slice(3);
  if (!TELEGRAM_ID_RE.test(telegramIdText)) {
    throw new ProductAuthError(401, 'INVALID_OIDC_STATE', '登录流程已失效，请重试');
  }

  const value = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1_000).toISOString();
  const userId = await authRpc<string>('issue_telegram_session', {
    p_telegram_id: telegramIdText,
    p_digest: digestSession(value),
    p_expires_at: expiresAt,
    p_origin_surface: currentOriginSurface('web'),
  });
  if (!userId) throw new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', '账号暂时不可用');
  observation.emit('auth.session.issued', 'auth.product_session', {
    outcome: 'succeeded',
    method: 'telegram',
  });
  return {
    status: 'completed',
    value,
    session: {
      userId,
      method: 'telegram',
      displayName: '你',
      expiresAt,
      telegramUserId: telegramIdText,
    },
    returnTo: safeReturnPath(row.return_path),
  };
}
