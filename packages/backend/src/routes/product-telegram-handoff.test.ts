import { createHash, randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fail } from '@miniapp/shared';

interface StoredLoginState {
  state_digest: string;
  binding_digest: string;
  nonce_digest: string;
  verifier_ciphertext: string;
  return_path: string;
  web_origin: string;
  claimed_at: string | null;
}

const STATE_KEY = randomBytes(32).toString('base64url');
const loginStates = new Map<string, StoredLoginState>();

const mocks = vi.hoisted(() => ({
  emit: vi.fn(),
  verifiedTelegramId: vi.fn(),
  tokenFetch: vi.fn(),
  originSurface: 'android',
}));

vi.mock('../platform/observability/runtime.js', () => ({
  observation: { emit: mocks.emit },
}));
vi.mock('../platform/observability/context.js', () => ({
  currentOriginSurface: () => mocks.originSurface,
}));
vi.mock('../platform/observability/fetch.js', () => ({
  clientFetch: () => mocks.tokenFetch,
}));
vi.mock('../features/product-auth/oidc-token.js', () => ({
  verifiedTelegramId: mocks.verifiedTelegramId,
}));
vi.mock('../platform/runtime-config.js', () => ({
  getProductAuthConfig: () => ({
    emailEnabled: true,
    telegramEnabled: true,
    origins: ['https://stmini.new.tg', 'https://android.themijing.com'],
    webOrigin: 'https://stmini.new.tg',
    telegramClientId: '123456789',
    telegramClientSecret: 'secret-value-not-logged',
    telegramCallback: 'https://api.stmini.new.tg/api/auth/telegram/callback',
    stateKey: STATE_KEY,
  }),
}));
vi.mock('../features/product-auth/repository.js', () => ({
  digestSession: (value: string) => createHash('sha256').update(value).digest('hex'),
  authRpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'create_auth_login_state') {
      const verifier = String(args.p_verifier);
      // 模拟数据库 CHECK(length(verifier_ciphertext) BETWEEN 30 AND 256) 与主键唯一约束。
      if (verifier.length < 30 || verifier.length > 256) {
        throw new Error(`verifier_ciphertext length out of bounds: ${verifier.length}`);
      }
      const key = String(args.p_state);
      if (loginStates.has(key)) throw new Error('duplicate key');
      loginStates.set(key, {
        state_digest: key,
        binding_digest: String(args.p_binding),
        nonce_digest: String(args.p_nonce),
        verifier_ciphertext: verifier,
        return_path: String(args.p_return_path),
        web_origin: String(args.p_origin),
        claimed_at: null,
      });
      return null;
    }
    if (name === 'claim_auth_login_state') {
      const row = loginStates.get(String(args.p_state));
      if (!row || row.binding_digest !== String(args.p_binding) || row.claimed_at) return [];
      row.claimed_at = new Date().toISOString();
      return [
        {
          verifier_ciphertext: row.verifier_ciphertext,
          nonce_digest: row.nonce_digest,
          return_path: row.return_path,
          web_origin: row.web_origin,
        },
      ];
    }
    if (name === 'issue_telegram_session') {
      return '10000000-0000-4000-8000-000000009999';
    }
    throw new Error(`unexpected rpc: ${name}`);
  }),
  issueTelegramMiniappSession: vi.fn(),
  readProductSession: vi.fn(),
}));
vi.mock('../features/product-auth/renewal.js', () => ({
  renewSessionOnUse: vi.fn(),
}));
vi.mock('../lib/user.js', () => ({
  getOrCreateDbUser: vi.fn(),
}));
vi.mock('../middleware/auth.js', () => ({
  requireTelegramAuth: vi.fn(),
}));

import { ProductAuthError } from '../features/product-auth/types.js';
import { registerProductAuthLimits } from '../features/product-auth/limits.js';
import { registerProductTelegramAuth } from './product-telegram-auth.js';

function extractCookieValue(header: string | string[] | undefined, name: string): string {
  const list = Array.isArray(header) ? header : header ? [header] : [];
  for (const item of list) {
    const match = item.match(new RegExp(`^${name}=([^;]*)`));
    if (match) return match[1]!;
  }
  return '';
}

const app = Fastify();
registerProductAuthLimits(app);
app.setErrorHandler((error, _request, reply) =>
  error instanceof ProductAuthError
    ? reply.status(error.status).send(fail(error.code, error.message))
    : reply.status(500).send(fail('INTERNAL', 'unexpected'))
);
registerProductTelegramAuth(app);

afterAll(() => app.close());

beforeEach(() => {
  vi.clearAllMocks();
  loginStates.clear();
  mocks.originSurface = 'android';
  mocks.verifiedTelegramId.mockResolvedValue(99887766);
  mocks.tokenFetch.mockResolvedValue(
    new Response(JSON.stringify({ id_token: 'mock-id-token' }), { status: 200 })
  );
});

describe('Android Telegram OIDC handoff flow', () => {
  it('completes start -> bridge -> callback -> exchange with isolated WebView and browser cookies', async () => {
    // 1. Android WebView 发起 handoff，获得回调同源 bridge URL 与 handoffId，WebView 侧持有专用 __Host-st_oidc_handoff
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/start',
      headers: { origin: 'https://android.themijing.com' },
      payload: { returnTo: '/profile', mode: 'handoff' },
    });
    expect(startRes.statusCode).toBe(200);
    const startData = startRes.json().data as { authorizationUrl: string; handoffId: string };
    expect(startData.handoffId).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const bridgeUrl = new URL(startData.authorizationUrl);
    expect(bridgeUrl.origin).toBe('https://api.stmini.new.tg');
    expect(bridgeUrl.pathname).toBe('/api/auth/telegram/bridge');
    const appBinding = extractCookieValue(startRes.headers['set-cookie'], '__Host-st_oidc_handoff');
    expect(appBinding).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(extractCookieValue(startRes.headers['set-cookie'], '__Host-st_oidc')).toBe('');
    // 确认绑定密钥不出现在浏览器 URL 中
    expect(startData.authorizationUrl).not.toContain(appBinding);

    // 授权前切回 App 换票返回 pending 且不清除 WebView Cookie
    const pendingRes = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/exchange',
      headers: {
        origin: 'https://android.themijing.com',
        cookie: `__Host-st_oidc_handoff=${appBinding}`,
      },
      payload: { handoffId: startData.handoffId },
    });
    expect(pendingRes.statusCode).toBe(200);
    expect(pendingRes.json().data).toEqual({ status: 'pending' });
    expect(pendingRes.headers['set-cookie']).toBeUndefined();

    // 2. 应用内 WebView 或外部浏览器打开 /bridge，获得独立 __Host-st_oidc（与 __Host-st_oidc_handoff 互不覆盖）并重定向到 oauth.telegram.org
    const bridgeRes = await app.inject({
      method: 'GET',
      url: `${bridgeUrl.pathname}${bridgeUrl.search}`,
    });
    expect(bridgeRes.statusCode).toBe(303);
    const tgAuthUrl = new URL(bridgeRes.headers.location as string);
    expect(tgAuthUrl.origin).toBe('https://oauth.telegram.org');
    expect(tgAuthUrl.pathname).toBe('/auth');
    const browserBinding = extractCookieValue(bridgeRes.headers['set-cookie'], '__Host-st_oidc');
    const modeCookie = extractCookieValue(bridgeRes.headers['set-cookie'], '__Host-st_oidc_mode');
    expect(browserBinding).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(browserBinding).not.toBe(appBinding);
    expect(modeCookie).toBe('handoff');

    // 3. Telegram 回调授权容器：不发 __Host-st_session、不跳 stmini.new.tg，返回 Android 完成页
    const callbackRes = await app.inject({
      method: 'GET',
      url: `/api/auth/telegram/callback?code=tg-code-1&state=${tgAuthUrl.searchParams.get('state')}`,
      headers: {
        cookie: `__Host-st_oidc_handoff=${appBinding}; __Host-st_oidc=${browserBinding}; __Host-st_oidc_mode=handoff`,
      },
    });
    expect(callbackRes.statusCode).toBe(200);
    expect(callbackRes.headers['content-type']).toContain('text/html');
    expect(callbackRes.body).toContain('Telegram 授权成功');
    expect(callbackRes.body).toContain('mijing://auth-return?status=ok');
    expect(extractCookieValue(callbackRes.headers['set-cookie'], '__Host-st_session')).toBe('');

    // 4. App 切回前台换票（即使同域同时携带两个 Cookie，仍精准使用 __Host-st_oidc_handoff 认领）
    const exchangeRes = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/exchange',
      headers: {
        origin: 'https://android.themijing.com',
        cookie: `__Host-st_oidc_handoff=${appBinding}; __Host-st_oidc=${browserBinding}`,
      },
      payload: { handoffId: startData.handoffId },
    });
    expect(exchangeRes.statusCode).toBe(200);
    expect(exchangeRes.json().data).toMatchObject({
      status: 'completed',
      returnTo: '/profile',
      session: {
        userId: '10000000-0000-4000-8000-000000009999',
        method: 'telegram',
        telegramUserId: '99887766',
      },
    });
    expect(extractCookieValue(exchangeRes.headers['set-cookie'], '__Host-st_session')).toMatch(
      /^[A-Za-z0-9_-]{43}$/
    );

    // 5. 二次重放换票不再签发会话
    const replayRes = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/exchange',
      headers: {
        origin: 'https://android.themijing.com',
        cookie: `__Host-st_oidc_handoff=${appBinding}`,
      },
      payload: { handoffId: startData.handoffId },
    });
    expect(replayRes.statusCode).toBe(200);
    expect(replayRes.json().data).toEqual({ status: 'pending' });
    expect(replayRes.headers['set-cookie']).toBeUndefined();
  });

  it('keeps backward compatibility when rolling-deploy client only sends legacy __Host-st_oidc to exchange', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/start',
      headers: { origin: 'https://android.themijing.com' },
      payload: { returnTo: '/characters', mode: 'handoff' },
    });
    const startData = startRes.json().data as { authorizationUrl: string; handoffId: string };
    const appBinding = extractCookieValue(startRes.headers['set-cookie'], '__Host-st_oidc_handoff');
    const bridgeUrl = new URL(startData.authorizationUrl);

    const bridgeRes = await app.inject({
      method: 'GET',
      url: `${bridgeUrl.pathname}${bridgeUrl.search}`,
    });
    const tgAuthUrl = new URL(bridgeRes.headers.location as string);
    const browserBinding = extractCookieValue(bridgeRes.headers['set-cookie'], '__Host-st_oidc');

    await app.inject({
      method: 'GET',
      url: `/api/auth/telegram/callback?code=tg-code-legacy&state=${tgAuthUrl.searchParams.get('state')}`,
      headers: { cookie: `__Host-st_oidc=${browserBinding}; __Host-st_oidc_mode=handoff` },
    });

    const legacyExchange = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/exchange',
      headers: {
        origin: 'https://android.themijing.com',
        cookie: `__Host-st_oidc=${appBinding}`,
      },
      payload: { handoffId: startData.handoffId },
    });
    expect(legacyExchange.statusCode).toBe(200);
    expect(legacyExchange.json().data).toMatchObject({
      status: 'completed',
      returnTo: '/characters',
    });
  });

  it('renders Android error HTML page instead of redirecting to web when handoff callback or bridge fails', async () => {
    const badBridge = await app.inject({
      method: 'GET',
      url: '/api/auth/telegram/bridge?t=tampered-ticket-value-000000000000000000',
    });
    expect(badBridge.statusCode).toBe(200);
    expect(badBridge.headers['content-type']).toContain('text/html');
    expect(badBridge.body).toContain('Telegram 登录未完成');

    const failedCallback = await app.inject({
      method: 'GET',
      url: `/api/auth/telegram/callback?code=bad&state=${'a'.repeat(43)}`,
      headers: { cookie: `__Host-st_oidc=${'b'.repeat(43)}; __Host-st_oidc_mode=handoff` },
    });
    expect(failedCallback.statusCode).toBe(200);
    expect(failedCallback.headers['content-type']).toContain('text/html');
    expect(failedCallback.body).toContain('Telegram 登录未完成');
    expect(failedCallback.headers.location).toBeUndefined();
  });

  it('rejects exchange when WebView binding cookie is missing and keeps web redirect login intact', async () => {
    const noCookie = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/exchange',
      headers: { origin: 'https://android.themijing.com' },
      payload: { handoffId: 'x'.repeat(43) },
    });
    expect(noCookie.statusCode).toBe(401);
    expect(noCookie.json().error.code).toBe('INVALID_OIDC_STATE');

    // Web 默认模式仍直接返回 https://oauth.telegram.org/auth 且无 handoffId
    const webStart = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/start',
      headers: { origin: 'https://stmini.new.tg' },
      payload: { returnTo: '/characters' },
    });
    expect(webStart.statusCode).toBe(200);
    const webData = webStart.json().data as { authorizationUrl: string; handoffId?: string };
    expect(webData.handoffId).toBeUndefined();
    expect(new URL(webData.authorizationUrl).origin).toBe('https://oauth.telegram.org');
  });
});
