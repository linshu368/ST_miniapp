import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ signin: vi.fn(), password: vi.fn() }));
vi.mock('../features/product-auth/email-signin.js', () => ({
  signInWithEmailCode: mocks.signin,
  setEmailPassword: mocks.password,
}));
vi.mock('../features/product-auth/settings.js', async (original) => ({
  ...(await original<typeof import('../features/product-auth/settings.js')>()),
  requireEmailEnabled: () => undefined,
}));
// 头里写身份类型：email / telegram / 没有（游客）。
vi.mock('../middleware/product-auth.js', () => ({
  readSessionCookie: (request: FastifyRequest) =>
    /__Host-st_session=([A-Za-z0-9_-]{43})/.exec(request.headers.cookie ?? '')?.[1],
  requireProductAuth: async (request: FastifyRequest, reply: FastifyReply) => {
    const kind = request.headers['x-kind'];
    if (kind === 'email')
      request.user = {
        authSubject: 'subject',
        method: 'email',
        businessUserId: '10000000-0000-4000-8000-000000000001',
        createdAt: '2026-12-04T00:00:00Z',
      };
    else if (kind === 'telegram') request.user = { id: 1, first_name: 'fixture' };
    else return reply.code(401).send({ rejected: true });
  },
}));
import { registerEmailSigninRoutes } from './product-auth-signin.js';

const app = Fastify();
registerEmailSigninRoutes(app);
afterEach(() => vi.clearAllMocks());
beforeEach(() => {
  mocks.signin.mockResolvedValue({ value: 'v'.repeat(43), expiresAt: 'later', userId: 'u' });
  mocks.password.mockResolvedValue({ value: 'w'.repeat(43), expiresAt: 'later', userId: 'u' });
});

describe('email code sign-in route', () => {
  it('issues the session cookie and returns the product session', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/email/signin',
      payload: { email: ' First@Example.invalid ', token: '123456' },
    });
    expect(r.statusCode).toBe(200);
    expect(mocks.signin).toHaveBeenCalledWith(
      { email: 'first@example.invalid', token: '123456' },
      undefined
    );
    expect(r.headers['set-cookie']).toContain(`__Host-st_session=${'v'.repeat(43)}`);
    expect(r.json().data).toMatchObject({ userId: 'u', method: 'email' });
  });
  it('hands the browser guest cookie to sign-in so the guest chats follow the account', async () => {
    const guestCookie = 'g'.repeat(43);
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/email/signin',
      headers: { cookie: `__Host-st_session=${guestCookie}` },
      payload: { email: 'first@example.invalid', token: '123456' },
    });
    expect(r.statusCode).toBe(200);
    expect(mocks.signin).toHaveBeenCalledWith(
      { email: 'first@example.invalid', token: '123456' },
      guestCookie
    );
  });
  it.each([{ email: 'x@example.invalid', token: '12' }, { email: 'bad', token: '123456' }, {}])(
    'rejects malformed input %j before calling the provider',
    async (payload) => {
      const r = await app.inject({ method: 'POST', url: '/api/auth/email/signin', payload });
      expect(r.statusCode).toBe(400);
      expect(mocks.signin).not.toHaveBeenCalled();
    }
  );
});

describe('set password route', () => {
  const set = (password: string, kind?: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/email/password',
      payload: { password },
      headers: kind ? { 'x-kind': kind } : {},
    });
  it('accepts a simple letters+digits password and re-issues this browser', async () => {
    const r = await set('abc123', 'email');
    expect(r.statusCode).toBe(200);
    expect(mocks.password).toHaveBeenCalledWith('subject', 'abc123');
    expect(r.headers['set-cookie']).toContain(`__Host-st_session=${'w'.repeat(43)}`);
  });
  it.each(['abc12', 'abcdefgh', '12345678'])(
    'rejects %s (too short, or not letters+digits)',
    async (pw) => {
      expect((await set(pw, 'email')).statusCode).toBe(400);
      expect(mocks.password).not.toHaveBeenCalled();
    }
  );
  it('requires a logged-in email account', async () => {
    expect((await set('abc123')).statusCode).toBe(401);
    expect((await set('abc123', 'telegram')).statusCode).toBe(403);
    expect(mocks.password).not.toHaveBeenCalled();
  });
});
