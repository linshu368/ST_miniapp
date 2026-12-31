import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADVANCED_CHAT_TURN_LIMIT_MS, type CardFormat } from '@miniapp/shared';
import {
  ADVANCED_STREAMING_STALE_SECONDS,
  STREAMING_STALE_SECONDS,
} from '../../infrastructure/repositories/conversation-history-types.js';
import { createTurnControl } from './turn-control.js';

const start = (cardFormat: CardFormat) => {
  const control = createTurnControl({
    turn: { historyId: 'reply', revision: 1 },
    sessionId: 'session',
    userId: 'user',
    requestedModelId: 'model',
    deadlineMs: 60_000,
    requestStartedAt: performance.now(),
    turnStartedAt: Date.now(),
    cardFormat,
    history: {
      requireTurnState: vi.fn().mockResolvedValue({ status: 'streaming', llm_finish_reason: null }),
    },
    observations: { markServer: vi.fn().mockResolvedValue(undefined) },
    log: { sys: { warn: vi.fn() }, biz: { info: vi.fn() } },
  } as unknown as Parameters<typeof createTurnControl>[0]);
  control.stopFirstTokenTimer();
  return control.signal;
};

describe('一轮最多写多久', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('纯文本卡 110 秒，大世界卡 180 秒', async () => {
    const [plain, world] = [start('simple'), start('advanced')];
    await vi.advanceTimersByTimeAsync(109_000);
    expect(plain.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect([plain.aborted, world.aborted]).toEqual([true, false]);
    await vi.advanceTimersByTimeAsync(68_000);
    expect(world.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(world.aborted).toBe(true);
  });

  it('残留回收比写作时限晚，不会把还在写的当成残留', () => {
    expect(STREAMING_STALE_SECONDS * 1000).toBeGreaterThan(110_000);
    expect(ADVANCED_STREAMING_STALE_SECONDS * 1000).toBeGreaterThan(ADVANCED_CHAT_TURN_LIMIT_MS);
  });
});
