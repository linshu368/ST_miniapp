import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UsageTimeRepository } from '../infrastructure/repositories/UsageTimeRepository.js';

const mocks = vi.hoisted(() => ({ denied: false, warn: vi.fn() }));
const userId = '22222222-2222-4222-8222-222222222222';

vi.mock('../middleware/auth.js', () => ({
  requireTelegramAuth: async (request: FastifyRequest, reply: FastifyReply) => {
    if (mocks.denied) return reply.code(401).send({ error: 'unauthorized' });
    request.user = { id: 123, first_name: 'fixture' };
  },
}));
vi.mock('../lib/user.js', () => ({ getOrCreateDbUser: async () => ({ id: userId }) }));
vi.mock('../lib/logger.js', () => ({
  requestLogger: () => ({ sys: { warn: mocks.warn } }),
}));
vi.mock('../lib/supabase.js', () => ({ getDomainDb: () => ({ rpc: vi.fn() }) }));

async function buildApp(record: UsageTimeRepository['record']) {
  const { default: usageTimeRoutes } = await import('./usage-time.js');
  const app = Fastify({ logger: false });
  await app.register(usageTimeRoutes, { repository: { record } as UsageTimeRepository });
  await app.ready();
  return app;
}

const post = (app: Awaited<ReturnType<typeof buildApp>>, payload: unknown) =>
  app.inject({ method: 'POST', url: '/api/telemetry/usage-time', payload: payload as object });

describe('POST /api/telemetry/usage-time', () => {
  beforeEach(() => {
    mocks.denied = false;
    mocks.warn.mockReset();
  });

  it('records the report for the database user', async () => {
    const record = vi.fn().mockResolvedValue(undefined);
    const app = await buildApp(record);
    const items = [
      { area: 'chat', seconds: 58 },
      { area: 'lobby', seconds: 2 },
    ];
    const response = await post(app, { items });
    expect(response.statusCode).toBe(202);
    expect(record).toHaveBeenCalledWith(userId, items);
  });

  it.each([
    { items: [] },
    { items: [{ area: 'novel', seconds: 10 }] },
    { items: [{ area: 'chat', seconds: 0 }] },
    { items: [{ area: 'chat', seconds: 901 }] },
    { items: [{ area: 'chat', seconds: 1.5 }] },
    {
      items: [
        { area: 'chat', seconds: 10 },
        { area: 'chat', seconds: 5 },
      ],
    },
    { items: [{ area: 'chat', seconds: 10, path: '/chat/x' }] },
  ])('rejects an invalid report without writing: %j', async (payload) => {
    const record = vi.fn();
    const app = await buildApp(record);
    expect((await post(app, payload)).statusCode).toBe(400);
    expect(record).not.toHaveBeenCalled();
  });

  it('requires a Telegram session', async () => {
    mocks.denied = true;
    const record = vi.fn();
    const app = await buildApp(record);
    expect((await post(app, { items: [{ area: 'chat', seconds: 5 }] })).statusCode).toBe(401);
    expect(record).not.toHaveBeenCalled();
  });

  it('limits uploads per user per minute', async () => {
    const record = vi.fn().mockResolvedValue(undefined);
    const app = await buildApp(record);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      statuses.push((await post(app, { items: [{ area: 'chat', seconds: 1 }] })).statusCode);
    }
    expect(statuses.slice(0, 10).every((status) => status === 202)).toBe(true);
    expect(statuses[10]).toBe(429);
    expect(record).toHaveBeenCalledTimes(10);
  });

  it('answers 503 and logs bounded fields when the write fails', async () => {
    const failure = new Error('保存使用时长失败');
    const app = await buildApp(vi.fn().mockRejectedValue(failure));
    const response = await post(app, {
      items: [
        { area: 'chat', seconds: 40 },
        { area: 'novel_read', seconds: 20 },
      ],
    });
    expect(response.statusCode).toBe(503);
    expect(mocks.warn).toHaveBeenCalledWith(
      { event: 'usage_time.record_failed', areaCount: 2, totalSeconds: 60, err: failure },
      'usage time record failed'
    );
  });
});
