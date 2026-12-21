import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fail } from '@miniapp/shared';

const mocks = vi.hoisted(() => ({
  getOrCreateDbUser: vi.fn(),
  issueTelegramMiniappSession: vi.fn(),
  readProductSession: vi.fn(),
  renewSessionOnUse: vi.fn(),
  emit: vi.fn(),
  origins: ['https://stmini.new.tg'],
}));

vi.mock('../lib/user.js', () => ({
  getOrCreateDbUser: mocks.getOrCreateDbUser,
}));
vi.mock('../features/product-auth/repository.js', () => ({
  issueTelegramMiniappSession: mocks.issueTelegramMiniappSession,
  readProductSession: mocks.readProductSession,
  revokeSession: vi.fn(),
}));
vi.mock('../features/product-auth/renewal.js', () => ({
  renewSessionOnUse: mocks.renewSessionOnUse,
  clearRejectedSession: async (_req: FastifyRequest, _rep: FastifyReply, payload: unknown) =>
    payload,
}));
vi.mock('../platform/observability/runtime.js', () => ({
  observation: { emit: mocks.emit },
}));
vi.mock('../platform/runtime-config.js', () => ({
  getProductAuthConfig: () => ({
    emailEnabled: false,
    telegramEnabled: false,
    origins: mocks.origins,
    webOrigin: 'https://stmini.new.tg',
    telegramClientId: '',
    telegramClientSecret: '',
    telegramCallback: '',
    stateKey: '',
  }),
}));
vi.mock('../platform/config.js', () => ({
  config: {
    nodeEnv: 'production',
    frontendUrl: 'https://app.themijing.com',
    frontendAllowedOrigins: ['https://android.themijing.com'],
  },
}));
vi.mock('../middleware/auth.js', () => ({
  requireTelegramAuth: async (request: FastifyRequest, reply: FastifyReply) => {
    const raw = request.headers['x-init-data'];
    if (raw === 'valid-tg-1001') {
      request.user = { id: 1001, first_name: 'Alice' };
      return;
    }
    if (raw === 'valid-tg-2002') {
      request.user = { id: 2002, first_name: 'Bob' };
      return;
    }
    return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
  },
}));

import { ProductAuthError } from '../features/product-auth/types.js';
import { registerProductAuthLimits } from '../features/product-auth/limits.js';
import { registerProductTelegramAuth } from './product-telegram-auth.js';
import { resolveRequestClientSurface } from '../platform/observability/http-business.js';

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
  mocks.getOrCreateDbUser.mockResolvedValue({
    id: '10000000-0000-4000-8000-000000001001',
    created_at: '2026-12-01T00:00:00Z',
  });
  mocks.issueTelegramMiniappSession.mockResolvedValue({
    value: 't'.repeat(43),
    expiresAt: '2027-01-20T00:00:00Z',
    userId: '10000000-0000-4000-8000-000000001001',
  });
  mocks.readProductSession.mockResolvedValue(null);
  mocks.renewSessionOnUse.mockResolvedValue(undefined);
});

describe('POST /api/auth/telegram/miniapp-session', () => {
  it('issues a 30-day HttpOnly cookie for allowed Mini App origin (FRONTEND_URL)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/miniapp-session',
      headers: {
        origin: 'https://app.themijing.com',
        'x-init-data': 'valid-tg-1001',
      },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.getOrCreateDbUser).toHaveBeenCalledOnce();
    expect(mocks.issueTelegramMiniappSession).toHaveBeenCalledWith(1001, '2026-12-01T00:00:00Z');
    expect(res.headers['set-cookie']).toContain(`__Host-st_session=${'t'.repeat(43)}`);
    expect(res.headers['set-cookie']).toContain('HttpOnly; Secure; SameSite=Lax');
    expect(res.json().data).toMatchObject({
      userId: '10000000-0000-4000-8000-000000001001',
      method: 'telegram',
      displayName: 'Alice',
      telegramUserId: '1001',
    });
    expect(mocks.emit).toHaveBeenCalledWith(
      'auth.telegram_miniapp.session',
      'auth.product_session',
      {
        outcome: 'succeeded',
        stage: 'issued',
      }
    );
  });

  it('reuses an existing valid cookie belonging to the same Telegram user', async () => {
    mocks.readProductSession.mockResolvedValue({
      businessUserId: '10000000-0000-4000-8000-000000001001',
      createdAt: '2026-12-01T00:00:00Z',
      method: 'telegram',
      id: 1001,
      first_name: '你',
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/miniapp-session',
      headers: {
        origin: 'https://app.themijing.com',
        'x-init-data': 'valid-tg-1001',
        cookie: `__Host-st_session=${'r'.repeat(43)}`,
      },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.issueTelegramMiniappSession).not.toHaveBeenCalled();
    expect(mocks.renewSessionOnUse).toHaveBeenCalledOnce();
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.json().data.telegramUserId).toBe('1001');
    expect(mocks.emit).toHaveBeenCalledWith(
      'auth.telegram_miniapp.session',
      'auth.product_session',
      {
        outcome: 'succeeded',
        stage: 'reused',
      }
    );
  });

  it('overwrites cookie cleanly when WebView switched to another Telegram account', async () => {
    mocks.readProductSession.mockResolvedValue({
      businessUserId: '10000000-0000-4000-8000-000000001001',
      createdAt: '2026-12-01T00:00:00Z',
      method: 'telegram',
      id: 1001,
      first_name: '你',
    });
    mocks.getOrCreateDbUser.mockResolvedValue({
      id: '20000000-0000-4000-8000-000000002002',
      created_at: '2026-12-02T00:00:00Z',
    });
    mocks.issueTelegramMiniappSession.mockResolvedValue({
      value: 'n'.repeat(43),
      expiresAt: '2027-01-20T00:00:00Z',
      userId: '20000000-0000-4000-8000-000000002002',
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/miniapp-session',
      headers: {
        origin: 'https://app.themijing.com',
        'x-init-data': 'valid-tg-2002',
        cookie: `__Host-st_session=${'r'.repeat(43)}`,
      },
    });
    expect(res.statusCode).toBe(200);
    expect(mocks.issueTelegramMiniappSession).toHaveBeenCalledWith(2002, '2026-12-02T00:00:00Z');
    expect(res.headers['set-cookie']).toContain(`__Host-st_session=${'n'.repeat(43)}`);
    expect(res.json().data.telegramUserId).toBe('2002');
  });

  it('rejects invalid initData with 401 and sets no cookie', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/miniapp-session',
      headers: {
        origin: 'https://app.themijing.com',
        'x-init-data': 'tampered',
      },
    });
    expect(res.statusCode).toBe(401);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(mocks.issueTelegramMiniappSession).not.toHaveBeenCalled();
  });

  it('rejects untrusted origins with 403 before auth handler', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/miniapp-session',
      headers: {
        origin: 'https://evil.example',
        'x-init-data': 'valid-tg-1001',
      },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.issueTelegramMiniappSession).not.toHaveBeenCalled();
  });

  it('propagates 503 when DB session issuance fails', async () => {
    mocks.issueTelegramMiniappSession.mockRejectedValue(
      new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', '认证服务暂时不可用')
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/telegram/miniapp-session',
      headers: {
        origin: 'https://app.themijing.com',
        'x-init-data': 'valid-tg-1001',
      },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('AUTH_DEPENDENCY_UNAVAILABLE');
    expect(res.headers['set-cookie']).toBeUndefined();
  });
});

describe('resolveRequestClientSurface origin inference for Simple GET', () => {
  it('infers telegram and android from Origin when X-Client-Surface is omitted', () => {
    const tgReq = {
      headers: { origin: 'https://app.themijing.com', cookie: '__Host-st_session=abc' },
    } as unknown as FastifyRequest;
    const androidReq = {
      headers: { origin: 'https://android.themijing.com', cookie: '__Host-st_session=abc' },
    } as unknown as FastifyRequest;
    const webReq = {
      headers: { origin: 'https://stmini.new.tg', cookie: '__Host-st_session=abc' },
    } as unknown as FastifyRequest;

    expect(resolveRequestClientSurface(tgReq)).toBe('telegram');
    expect(resolveRequestClientSurface(androidReq)).toBe('android');
    expect(resolveRequestClientSurface(webReq)).toBe('web');
  });
});
