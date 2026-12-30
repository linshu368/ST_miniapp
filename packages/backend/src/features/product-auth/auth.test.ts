import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  telegram: vi.fn(),
  revoke: vi.fn(),
  renew: vi.fn(),
}));
vi.mock('./repository.js', () => ({
  readProductSession: mocks.read,
  revokeSession: mocks.revoke,
  renewProductSession: mocks.renew,
}));
vi.mock('../../middleware/auth.js', () => ({
  requireTelegramAuth: mocks.telegram,
  optionalTelegramAuth: vi.fn(async () => {}),
}));
vi.mock('../../platform/runtime-config.js', () => ({
  getProductAuthConfig: () => ({
    emailEnabled: true,
    origins: ['https://web.example.invalid'],
    reservedEmails: [],
  }),
}));
import { ProductAuthError } from './types.js';
import {
  isTelegramMiniappRequest,
  requireProductAuth,
  optionalProductAuth,
  requireTelegramIdentity,
} from '../../middleware/product-auth.js';
import { sessionCookie } from './settings.js';
import { clearRejectedSession, clearSessionRenewalThrottle, renewSessionOnUse } from './renewal.js';

const cookie = `__Host-st_session=${'a'.repeat(43)}`;
async function appFor(optional = false) {
  const app = Fastify();
  app.route({
    method: ['GET', 'POST'],
    url: '/private',
    preHandler: [optional ? optionalProductAuth : requireProductAuth],
    handler: async (request) => ({ user: request.user ?? null }),
  });
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  clearSessionRenewalThrottle();
  mocks.read.mockResolvedValue({
    businessUserId: '10000000-0000-4000-8000-000000000001',
    createdAt: '2026-11-29T00:00:00Z',
    authSubject: 'subject',
    method: 'email',
  });
  mocks.telegram.mockImplementation(async (_request, reply) =>
    reply.status(401).send({ rejected: true })
  );
});

describe('product identity guard', () => {
  it('uses the signed Telegram guard unchanged when there is no cookie', async () => {
    const app = await appFor();
    try {
      expect((await app.inject('/private')).statusCode).toBe(401);
      expect(mocks.telegram).toHaveBeenCalledOnce();
      expect(mocks.read).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
  it('resolves a cookie to an email UUID without inventing a Telegram ID', async () => {
    const app = await appFor();
    try {
      const response = await app.inject({ url: '/private', headers: { cookie } });
      expect(response.statusCode).toBe(200);
      expect(response.json().user.businessUserId).toBe('10000000-0000-4000-8000-000000000001');
      expect(response.json().user.id).toBeUndefined();
      expect(response.headers['cache-control']).toBe('private, no-store');
    } finally {
      await app.close();
    }
  });
  it('rejects mixed credentials before reading either identity', async () => {
    const app = await appFor();
    try {
      expect(
        (await app.inject({ url: '/private', headers: { cookie, 'x-init-data': 'synthetic' } }))
          .statusCode
      ).toBe(400);
      expect(mocks.read).not.toHaveBeenCalled();
      expect(mocks.telegram).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
  it.each([undefined, 'https://attacker.example.invalid', 'null'])(
    'rejects cookie writes from %s',
    async (origin) => {
      const app = await appFor();
      try {
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/private',
              headers: { cookie, ...(origin ? { origin } : {}) },
            })
          ).statusCode
        ).toBe(403);
        expect(mocks.read).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    }
  );
  it('allows a cookie write only from the configured exact product origin', async () => {
    const app = await appFor();
    try {
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/private',
            headers: { cookie, origin: 'https://web.example.invalid' },
          })
        ).statusCode
      ).toBe(200);
    } finally {
      await app.close();
    }
  });
  it('distinguishes an expired session from a dependency outage', async () => {
    const app = await appFor();
    try {
      mocks.read.mockResolvedValueOnce(null);
      expect((await app.inject({ url: '/private', headers: { cookie } })).statusCode).toBe(401);
      mocks.read.mockRejectedValueOnce(
        new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', 'unavailable')
      );
      expect((await app.inject({ url: '/private', headers: { cookie } })).statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });
  it('allows optional anonymous reads, but does not downgrade invalid credentials to anonymous', async () => {
    const app = await appFor(true);
    try {
      expect((await app.inject('/private')).json()).toEqual({ user: null });
      mocks.read.mockResolvedValueOnce(null);
      expect((await app.inject({ url: '/private', headers: { cookie } })).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
  it('uses a host-only secure HttpOnly cookie and clears it with identical scope', () => {
    expect(sessionCookie('value')).toContain(
      'Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000'
    );
    expect(sessionCookie('', true)).toContain('Max-Age=0');
    expect(sessionCookie('value')).not.toContain('Domain=');
  });
  it.each(['__Host-st_session=invalid', `${cookie}; ${cookie}`, '__Host-st_session='])(
    'rejects malformed or duplicate session cookies without fallback: %s',
    async (value) => {
      const app = await appFor(true);
      try {
        expect((await app.inject({ url: '/private', headers: { cookie: value } })).statusCode).toBe(
          401
        );
        expect(mocks.telegram).not.toHaveBeenCalled();
        expect(mocks.read).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    }
  );
  it('restricts Telegram evidence to a trusted Telegram identity, including OIDC sessions', async () => {
    const app = Fastify();
    app.get('/telegram-only', { preHandler: [requireTelegramIdentity] }, async () => ({
      ok: true,
    }));
    try {
      const denied = await app.inject({ url: '/telegram-only', headers: { cookie } });
      expect(denied.statusCode).toBe(403);
      expect(denied.json().error.code).toBe('TELEGRAM_IDENTITY_REQUIRED');
      mocks.read.mockResolvedValueOnce({
        businessUserId: '10000000-0000-4000-8000-000000000001',
        createdAt: '2026-11-29T00:00:00Z',
        method: 'telegram',
        id: 123,
        first_name: 'Fixture',
      });
      expect((await app.inject({ url: '/telegram-only', headers: { cookie } })).statusCode).toBe(
        200
      );
    } finally {
      await app.close();
    }
  });
  it('recognises the Telegram mini app on cookie reads, but not Telegram login on the web', async () => {
    const app = Fastify();
    app.get('/surface', { preHandler: [requireProductAuth] }, async (request) => ({
      miniapp: isTelegramMiniappRequest(request),
    }));
    const telegram = {
      businessUserId: '10000000-0000-4000-8000-000000000001',
      createdAt: '2026-11-29T00:00:00Z',
      method: 'telegram',
      id: 123,
      first_name: 'Fixture',
    };
    const read = async (origin?: string) =>
      (
        await app.inject({ url: '/surface', headers: { cookie, ...(origin ? { origin } : {}) } })
      ).json().miniapp;
    try {
      mocks.read.mockResolvedValue(telegram);
      expect(await read('https://app.themijing.com')).toBe(true);
      expect(await read('https://android.themijing.com')).toBe(false);
      expect(await read()).toBe(false);
      mocks.read.mockResolvedValue({ ...telegram, method: 'email', id: undefined });
      expect(await read('https://app.themijing.com')).toBe(false);
      mocks.telegram.mockImplementation(async (request) => {
        request.user = { id: 123, first_name: 'Fixture' };
      });
      expect(
        (await app.inject({ url: '/surface', headers: { 'x-init-data': 'synthetic' } })).json()
          .miniapp
      ).toBe(true);
    } finally {
      await app.close();
    }
  });
});

describe('web guest chat identity', () => {
  const guest = {
    businessUserId: '10000000-0000-4000-8000-000000000009',
    createdAt: '2026-12-04T00:00:00Z',
    method: 'guest',
  };
  async function guestApp() {
    const app = Fastify();
    const handler = async (request: { user?: unknown }) => ({ user: request.user ?? null });
    app.get('/chat', { preHandler: [requireProductAuth], config: { guestChat: true } }, handler);
    app.get('/wallet', { preHandler: [requireProductAuth] }, handler);
    app.get('/public', { preHandler: [optionalProductAuth] }, handler);
    return app;
  }
  beforeEach(() => mocks.read.mockResolvedValue(guest));

  it('lets a guest session reach only routes that declare guestChat', async () => {
    const app = await guestApp();
    try {
      const chat = await app.inject({ url: '/chat', headers: { cookie } });
      expect(chat.statusCode).toBe(200);
      expect(chat.json().user).toMatchObject({ method: 'guest' });
      const wallet = await app.inject({ url: '/wallet', headers: { cookie } });
      expect(wallet.statusCode).toBe(403);
      expect(wallet.json().error.code).toBe('ACCOUNT_REQUIRED');
    } finally {
      await app.close();
    }
  });
  it('treats a guest as anonymous on optional public reads', async () => {
    const app = await guestApp();
    try {
      const response = await app.inject({ url: '/public', headers: { cookie } });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ user: null });
    } finally {
      await app.close();
    }
  });
});

describe('session renewal on use', () => {
  const value = 'a'.repeat(43);
  async function renewApp(withCookie = true) {
    const app = Fastify();
    app.get('/session', async (request, reply) => {
      await renewSessionOnUse(request, reply, withCookie ? value : undefined, 'email');
      return { ok: true };
    });
    return app;
  }
  function maxAge(header: string | string[] | number | undefined): number {
    return Number(/Max-Age=(\d+)/.exec(String(header))?.[1]);
  }

  it('re-issues the same cookie with the database expiry when the session was extended', async () => {
    mocks.renew.mockResolvedValueOnce(new Date(Date.now() + 30 * 86_400_000).toISOString());
    const app = await renewApp();
    try {
      const response = await app.inject('/session');
      expect(response.statusCode).toBe(200);
      expect(mocks.renew).toHaveBeenCalledWith(value, 'email');
      expect(String(response.headers['set-cookie'])).toContain(`__Host-st_session=${value};`);
      expect(String(response.headers['set-cookie'])).toContain('HttpOnly; Secure; SameSite=Lax');
      expect(Math.abs(maxAge(response.headers['set-cookie']) - 30 * 86_400)).toBeLessThanOrEqual(2);
    } finally {
      await app.close();
    }
  });
  it('keeps the cookie no longer than the one year cap returned by the database', async () => {
    mocks.renew.mockResolvedValueOnce(new Date(Date.now() + 5 * 86_400_000).toISOString());
    const app = await renewApp();
    try {
      const response = await app.inject('/session');
      expect(Math.abs(maxAge(response.headers['set-cookie']) - 5 * 86_400)).toBeLessThanOrEqual(2);
    } finally {
      await app.close();
    }
  });
  it('sends no cookie when the database did not extend, and skips requests without one', async () => {
    mocks.renew.mockResolvedValueOnce(null);
    const app = await renewApp();
    const initDataApp = await renewApp(false);
    try {
      expect((await app.inject('/session')).headers['set-cookie']).toBeUndefined();
      expect((await initDataApp.inject('/session')).headers['set-cookie']).toBeUndefined();
      expect(mocks.renew).toHaveBeenCalledOnce();
    } finally {
      await app.close();
      await initDataApp.close();
    }
  });
  it('does not fail the session check when renewal is unavailable', async () => {
    mocks.renew.mockRejectedValueOnce(
      new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', '认证服务暂时不可用')
    );
    const app = await renewApp();
    try {
      const response = await app.inject('/session');
      expect(response.statusCode).toBe(200);
      expect(response.headers['set-cookie']).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});

describe('rejected session cookie cleanup', () => {
  async function sessionApp() {
    const app = Fastify();
    app.get(
      '/session',
      { preHandler: [requireProductAuth], onSend: clearRejectedSession },
      async (request) => ({ user: request.user ?? null })
    );
    return app;
  }
  it('clears a revoked or expired cookie so the browser can browse as a guest', async () => {
    mocks.read.mockResolvedValueOnce(null);
    const app = await sessionApp();
    try {
      const response = await app.inject({ url: '/session', headers: { cookie } });
      expect(response.statusCode).toBe(401);
      expect(String(response.headers['set-cookie'])).toContain('__Host-st_session=;');
      expect(String(response.headers['set-cookie'])).toContain('Max-Age=0');
    } finally {
      await app.close();
    }
  });
  it('leaves valid sessions and requests without a session cookie alone', async () => {
    const app = await sessionApp();
    try {
      const ok = await app.inject({ url: '/session', headers: { cookie } });
      expect(ok.statusCode).toBe(200);
      expect(ok.headers['set-cookie']).toBeUndefined();
      const none = await app.inject('/session');
      expect(none.statusCode).toBe(401);
      expect(none.headers['set-cookie']).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});
