import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ count: vi.fn() }));
vi.mock('../../infrastructure/repositories/ConversationHistoryRepository.js', () => ({
  ConversationHistoryRepository: class {
    countUserTurns = mocks.count;
  },
}));
import { assertGuestTurnAllowed, readGuestChatUsage } from './guest-limit.js';
import type { RequestLogger } from '../../lib/logger.js';

const log = { biz: { info: vi.fn() } } as unknown as RequestLogger;
const allowed = (mode: 'send' | 'regenerate') => assertGuestTurnAllowed('guest', mode, log);

beforeEach(() => vi.clearAllMocks());

describe('guest chat allowance (5 turns across characters, 10 generations)', () => {
  it('lets the 5th turn through and stops the 6th', async () => {
    mocks.count.mockResolvedValue({ turns: 4, generations: 4 });
    await expect(allowed('send')).resolves.toBeUndefined();
    mocks.count.mockResolvedValue({ turns: 5, generations: 5 });
    await expect(allowed('send')).rejects.toMatchObject({ code: 'guest_turn_limit' });
  });
  it('does not count regenerations as turns but stops the 11th generation', async () => {
    mocks.count.mockResolvedValue({ turns: 5, generations: 9 });
    await expect(allowed('regenerate')).resolves.toBeUndefined();
    mocks.count.mockResolvedValue({ turns: 3, generations: 10 });
    await expect(allowed('regenerate')).rejects.toMatchObject({ code: 'guest_turn_limit' });
    await expect(allowed('send')).rejects.toMatchObject({ code: 'guest_turn_limit' });
  });
  it('reports usage for the client, marking either limit as exhausted', async () => {
    await expect(readGuestChatUsage('guest', { turns: 2, generations: 3 })).resolves.toEqual({
      used: 2,
      limit: 5,
      exhausted: false,
    });
    await expect(readGuestChatUsage('guest', { turns: 3, generations: 10 })).resolves.toEqual({
      used: 3,
      limit: 5,
      exhausted: true,
    });
    expect(mocks.count).not.toHaveBeenCalled();
  });
});
