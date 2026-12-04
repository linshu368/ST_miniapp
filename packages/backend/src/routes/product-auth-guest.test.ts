import Fastify, { type FastifyRequest } from 'fastify';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fail } from '@miniapp/shared';

const mocks = vi.hoisted(() => ({ issue: vi.fn(), read: vi.fn(), usage: vi.fn() }));
vi.mock('../features/product-auth/repository.js', () => ({
  issueGuestSession: mocks.issue,
  readProductSession: mocks.read,
}));
vi.mock('../features/product-auth/settings.js', async (original) => ({
  ...(await original<typeof import('../features/product-auth/settings.js')>()),
  requireEmailEnabled: () => undefined,
}));
vi.mock('../features/conversations/guest-limit.js', () => ({ readGuestChatUsage: mocks.usage }));
vi.mock('../middleware/product-auth.js', () => ({
  readSessionCookie: (request: FastifyRequest) =>
    /__Host-st_session=([A-Za-z0-9_-]{43})/.exec(request.headers.cookie ?? '')?.[1],
}));
import { ProductAuthError } from '../features/product-auth/types.js';
import { registerGuestSessionRoute } from './product-auth-guest.js';

const app = Fastify();
app.setErrorHandler((error, _request, reply) =>
  error instanceof ProductAuthError
    ? reply.status(error.status).send(fail(error.code, error.message))
    : reply.status(500).send(fail('INTERNAL', 'unexpected'))
);
registerGuestSessionRoute(app);
afterAll(() => app.close());
beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue(null);
  mocks.issue.mockResolvedValue({
    value: 'g'.repeat(43),
    expiresAt: '2027-01-03T00:00:00Z',
    userId: '10000000-0000-4000-8000-000000000009',
    createdAt: '2026-12-04T00:00:00Z',
  });
  mocks.usage.mockResolvedValue({ used: 2, limit: 5, exhausted: false });
});

describe('POST /api/auth/guest', () => {
  it('issues a guest session cookie with the full 5-turn allowance', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/auth/guest' });
    expect(r.statusCode).toBe(200);
    expect(mocks.issue).toHaveBeenCalledExactlyOnceWith(600);
    expect(r.headers['set-cookie']).toContain(`__Host-st_session=${'g'.repeat(43)}`);
    expect(r.json().data).toMatchObject({
      method: 'guest',
      guestChat: { used: 0, limit: 5, exhausted: false },
    });
  });
  it('reuses a live guest session instead of creating another identity', async () => {
    mocks.read.mockResolvedValue({
      businessUserId: '10000000-0000-4000-8000-000000000009',
      createdAt: '2026-12-04T00:00:00Z',
      method: 'guest',
    });
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/guest',
      headers: { cookie: `__Host-st_session=${'h'.repeat(43)}` },
    });
    expect(r.statusCode).toBe(200);
    expect(mocks.issue).not.toHaveBeenCalled();
    expect(r.headers['set-cookie']).toBeUndefined();
    expect(r.json().data).toMatchObject({ method: 'guest', guestChat: { used: 2 } });
  });
  it('says the daily guest capacity is full so the sheet can ask for sign-up', async () => {
    mocks.issue.mockResolvedValue(null);
    const r = await app.inject({ method: 'POST', url: '/api/auth/guest' });
    expect(r.statusCode).toBe(429);
    expect(r.json().error.code).toBe('GUEST_CAPACITY');
    expect(r.headers['set-cookie']).toBeUndefined();
  });
  it('never creates guests inside Telegram', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/auth/guest',
      headers: { 'x-init-data': 'query_id=fixture' },
    });
    expect(r.statusCode).toBe(400);
    expect(mocks.issue).not.toHaveBeenCalled();
  });
});
