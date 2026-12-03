import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../platform/runtime-config.js', () => ({
  getProductAuthConfig: () => ({ origins: ['https://web.example.invalid'] }),
}));
import { registerProductAuthLimits } from './limits.js';

describe('product authentication ingress', () => {
  it('requires an exact product origin before any authentication handler runs', async () => {
    const handler = vi.fn(() => ({ confirmed: true }));
    const app = Fastify();
    registerProductAuthLimits(app);
    app.post('/api/auth/email/login', handler);
    try {
      expect(
        (await app.inject({ method: 'POST', url: '/api/auth/email/login', payload: {} })).statusCode
      ).toBe(403);
      expect(handler).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
  it('limits one normalized account without turning a shared proxy into a twelve-user limit', async () => {
    const app = Fastify();
    registerProductAuthLimits(app);
    app.post('/api/auth/email/login', async () => ({ confirmed: true }));
    const send = (email: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/email/login',
        headers: { origin: 'https://web.example.invalid' },
        payload: { email },
      });
    try {
      for (let i = 0; i < 12; i++)
        expect((await send('first@example.invalid')).statusCode).toBe(200);
      const response = await send(' FIRST@EXAMPLE.INVALID ');
      expect(response.statusCode).toBe(429);
      expect(response.headers['retry-after']).toBe('60');
      expect((await send('second@example.invalid')).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
