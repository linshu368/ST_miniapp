import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  readOne: vi.fn(),
  touch: vi.fn(),
  readStates: vi.fn(),
  readPaymentFacts: vi.fn(),
}));

vi.mock('../middleware/auth.js', () => ({
  requireTelegramAuth: async (request: { user?: unknown }) => {
    request.user = { id: 12345, first_name: 'Fixture' };
  },
}));
vi.mock('../lib/user.js', () => ({
  getOrCreateDbUserRecord: async () => ({
    id: '11111111-1111-4111-8111-111111111111',
    total_round: 4,
    created_at: '2026-11-01T00:00:00Z',
  }),
}));
vi.mock('../infrastructure/repositories/UserMarksRepository.js', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../infrastructure/repositories/UserMarksRepository.js')
  >()),
  UserMarksRepository: class {
    readOne = mocks.readOne;
    touch = mocks.touch;
  },
}));
vi.mock('../infrastructure/repositories/GrowthPromptRepository.js', () => ({
  GrowthPromptRepository: class {
    readStates = mocks.readStates;
    readPaymentFacts = mocks.readPaymentFacts;
  },
}));
// 进群 / VIP 都关着：这里只看后台回复引导
vi.mock('../features/community/config.js', () => ({
  readOfficialCommunityConfig: async () => ({ enabled: false }),
}));
vi.mock('../features/free-zone/config.js', () => ({
  fetchFreeZoneConfig: async () => ({ enabled: false, access: { enabled: false } }),
}));
vi.mock('../platform/vip-strategy.js', () => ({ readVipStrategy: async () => ({}) }));

const { default: growthPromptRoutes } = await import('./growth-prompts.js');

async function call(method: 'GET' | 'POST', url: string, payload?: unknown) {
  const app = Fastify();
  await app.register(growthPromptRoutes);
  try {
    return await app.inject({ method, url, payload: payload as Record<string, unknown> });
  } finally {
    await app.close();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.readStates.mockResolvedValue(new Map());
  mocks.readPaymentFacts.mockResolvedValue({ vipValidUntil: null, hasPaid: false });
  mocks.readOne.mockResolvedValue(null);
  mocks.touch.mockResolvedValue(undefined);
});

describe('GET /api/growth/prompts reply_tour', () => {
  it('offers the tour (10 rounds, 6s) until it has been shown once', async () => {
    const fresh = await call('GET', '/api/growth/prompts');
    expect(fresh.statusCode).toBe(200);
    expect(fresh.json().data.reply_tour).toEqual({ at_rounds: 10, wait_ms: 6000 });

    mocks.readOne.mockResolvedValue({ mark_key: 'reply_tour.shown', count: 1 });
    const taught = await call('GET', '/api/growth/prompts');
    expect(taught.json().data.reply_tour).toBeNull();
  });

  it('fails closed with 503 when the mark cannot be read', async () => {
    mocks.readOne.mockRejectedValue(new Error('db down'));
    expect((await call('GET', '/api/growth/prompts')).statusCode).toBe(503);
  });
});

describe('POST /api/growth/reply-tour/events', () => {
  it('records the mark only when the tour is shown', async () => {
    const shown = await call('POST', '/api/growth/reply-tour/events', { event: 'shown' });
    expect(shown.json().data).toEqual({ recorded: true });
    expect(mocks.touch).toHaveBeenCalledWith(
      '11111111-1111-4111-8111-111111111111',
      'reply_tour.shown'
    );

    mocks.touch.mockClear();
    const aborted = await call('POST', '/api/growth/reply-tour/events', {
      event: 'aborted',
      step: 'book',
    });
    expect(aborted.json().data).toEqual({ recorded: false });
    expect(mocks.touch).not.toHaveBeenCalled();
  });

  it('rejects unknown events, steps and extra fields', async () => {
    for (const payload of [
      { event: 'clicked' },
      { event: 'skipped', step: 'nowhere' },
      { event: 'shown', user_id: 1 },
    ]) {
      expect((await call('POST', '/api/growth/reply-tour/events', payload)).statusCode).toBe(400);
    }
    expect(mocks.touch).not.toHaveBeenCalled();
  });

  it('returns 503 when the mark write fails', async () => {
    mocks.touch.mockRejectedValue(new Error('db down'));
    const res = await call('POST', '/api/growth/reply-tour/events', { event: 'shown' });
    expect(res.statusCode).toBe(503);
  });
});
