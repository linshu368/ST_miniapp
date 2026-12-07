import Fastify, { type FastifyRequest } from 'fastify';
import { describe, it, expect, vi } from 'vitest';
import { UserOnboardingSchema } from '@miniapp/shared';

const user = vi.hoisted(() => vi.fn());
const firstChatMocks = vi.hoisted(() => ({
  resolveFirstChatExperiment: vi.fn(),
  loadStarterCards: vi.fn(),
  generateStarterChips: vi.fn(),
}));
vi.mock('../lib/user.js', () => ({ getOrCreateDbUserRecord: user }));
vi.mock('../features/growth/first-chat-experiment.js', () => firstChatMocks);
vi.mock('../middleware/auth.js', () => ({
  requireTelegramAuth: async (request: FastifyRequest) => {
    if (request.headers['x-test-auth']) request.user = { id: 123, first_name: 'Preview' };
  },
}));
import { onboardingEligibility, registerUserOnboardingRoute } from './user-onboarding.js';

describe('onboarding is optional and only for server-confirmed newcomers', () => {
  const now = Date.parse('2026-11-06T10:00:00Z');
  it('uses age and actual rounds, never an empty browser cache', () => {
    expect(onboardingEligibility('2026-11-06T09:00:00Z', 0, now)).toEqual({
      eligible: true,
      expires_at: '2026-11-13T09:00:00.000Z',
    });
    for (const [date, rounds] of [
      ['2026-11-05T10:00:00Z', 0],
      ['2026-11-06T09:00:00Z', 10],
      ['invalid', 0],
      ['2026-11-07T09:00:00Z', 0],
    ] as const)
      expect(onboardingEligibility(date, rounds, now).eligible).toBe(false);
  });
  it('requires auth and handles read failure without leaking details', async () => {
    const app = Fastify();
    registerUserOnboardingRoute(app);
    expect((await app.inject('/api/users/onboarding')).statusCode).toBe(401);
    user.mockRejectedValueOnce(new Error('private detail'));
    const failed = await app.inject({
      url: '/api/users/onboarding',
      headers: { 'x-test-auth': 'yes' },
    });
    expect(failed.statusCode).toBe(503);
    expect(failed.body).not.toContain('private detail');
    user.mockResolvedValueOnce({ created_at: new Date().toISOString(), total_round: 0 });
    const ok = await app.inject({
      url: '/api/users/onboarding',
      headers: { 'x-test-auth': 'yes' },
    });
    expect(ok.statusCode).toBe(200);
    expect(UserOnboardingSchema.parse(ok.json().data).eligible).toBe(true);
    expect(ok.headers['cache-control']).toBe('private, no-store');

    firstChatMocks.resolveFirstChatExperiment.mockResolvedValueOnce({
      mode: 'icebreaker',
      maxStarterTurns: 3,
      quickCardCount: 3,
    });
    firstChatMocks.loadStarterCards.mockResolvedValueOnce([
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: '清冷师尊',
        avatar_url: 'https://example.com/a.png',
        tagline: '师尊修为尽失的那一夜',
      },
    ]);
    user.mockResolvedValueOnce({
      id: 'user-uuid-1',
      created_at: new Date().toISOString(),
      total_round: 0,
    });
    const icebreaker = await app.inject({
      url: '/api/users/onboarding',
      headers: { 'x-test-auth': 'yes' },
    });
    expect(icebreaker.statusCode).toBe(200);
    const parsedIcebreaker = UserOnboardingSchema.parse(icebreaker.json().data);
    expect(parsedIcebreaker.first_chat_mode).toBe('icebreaker');
    expect(parsedIcebreaker.starter_cards).toHaveLength(1);

    firstChatMocks.loadStarterCards.mockClear();
    firstChatMocks.resolveFirstChatExperiment.mockResolvedValueOnce({
      mode: 'icebreaker',
      maxStarterTurns: 3,
      quickCardCount: 0,
    });
    user.mockResolvedValueOnce({
      id: 'user-uuid-2',
      created_at: new Date().toISOString(),
      total_round: 0,
    });
    const chipsOnly = await app.inject({
      url: '/api/users/onboarding',
      headers: { 'x-test-auth': 'yes' },
    });
    expect(chipsOnly.statusCode).toBe(200);
    const parsedChipsOnly = UserOnboardingSchema.parse(chipsOnly.json().data);
    expect(parsedChipsOnly.first_chat_mode).toBe('icebreaker');
    expect(parsedChipsOnly.starter_cards).toEqual([]);
    expect(firstChatMocks.loadStarterCards).not.toHaveBeenCalled();

    firstChatMocks.generateStarterChips.mockResolvedValueOnce(['凑近轻声追问', '笑着顺水推舟']);
    const chipsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/users/onboarding/starter-chips',
      headers: { 'x-test-auth': 'yes' },
      payload: {
        character_id: '11111111-1111-4111-8111-111111111111',
        message_id: 'm-1',
        turn_index: 0,
        character_name: '清冷师尊',
        assistant_text: '她微微蹙眉看向你。',
      },
    });
    expect(chipsRes.statusCode).toBe(200);
    expect(chipsRes.json().data.chips).toEqual(['凑近轻声追问', '笑着顺水推舟']);

    await app.close();
  });
});
