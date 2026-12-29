import { describe, expect, it, vi } from 'vitest';
import type { FastifyBaseLogger } from 'fastify';
import {
  EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
  resolveExperimentStageLabel,
} from '@miniapp/shared';

vi.mock('../../lib/db.js', () => ({ prisma: {}, queryRestShapedRows: vi.fn() }));
vi.mock('../../routes/characters.js', () => ({
  resolvePublicCharacterAvatarUrls: vi.fn(async () => new Map()),
}));

import { prepareExitCardRelay, recordExitCardRelayEvent } from './exit-card-relay-experiment.js';

const fakeLog = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
} as unknown as FastifyBaseLogger;

const CHAR_1 = '10000000-0000-4000-8000-000000000001';
const CHAR_2 = '10000000-0000-4000-8000-000000000002';
const CHAR_3 = '10000000-0000-4000-8000-000000000003';

describe('resolveExperimentStageLabel', () => {
  it('parses stage2/3/4 prefixes and ignores legacy keys', () => {
    expect(resolveExperimentStageLabel('stage3-2026-12-29-exit-card-relay')).toBe('阶段3');
    expect(resolveExperimentStageLabel('stage2-foo')).toBe('阶段2');
    expect(resolveExperimentStageLabel('stage4_bar')).toBe('阶段4');
    expect(resolveExperimentStageLabel('2026-12-29-premium-first20')).toBeNull();
  });
});

describe('exit-card-relay-experiment', () => {
  it('rejects non-Telegram sessions or users who already played >=2 characters', async () => {
    const resolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
      variant: 'treatment',
      params: { enabled: true },
      overridden: false,
    });

    const webRes = await prepareExitCardRelay(
      { userId: 'u-1', currentCharacterId: CHAR_1, isTelegramNative: false, log: fakeLog },
      { resolver }
    );
    expect(webRes.eligible).toBe(false);
    expect(resolver).not.toHaveBeenCalled();

    const multiCardRes = await prepareExitCardRelay(
      { userId: 'u-1', currentCharacterId: CHAR_1, isTelegramNative: true, log: fakeLog },
      {
        resolver,
        hasTriggeredMark: async () => false,
        getPlayedCharacterIds: async () => [CHAR_1, CHAR_2],
      }
    );
    expect(multiCardRes.eligible).toBe(false);
    // Must preview with persist: false so non-exiting users are not prematurely enrolled
    expect(resolver).toHaveBeenCalledWith(
      'u-1',
      EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
      expect.anything(),
      { persist: false }
    );
  });

  it('returns eligible control without cards and eligible treatment with filtered cards', async () => {
    const controlRes = await prepareExitCardRelay(
      { userId: 'u-c', currentCharacterId: CHAR_1, isTelegramNative: true, log: fakeLog },
      {
        resolver: async () => ({
          experimentKey: EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
          variant: 'control',
          params: { enabled: false },
          overridden: false,
        }),
        hasTriggeredMark: async () => false,
        getPlayedCharacterIds: async () => [CHAR_1],
      }
    );
    expect(controlRes).toEqual({
      eligible: true,
      variant: 'control',
      min_turns: 3,
      max_turns: 25,
      cards: [],
    });

    const getRelayCards = vi.fn(async () => [
      { id: CHAR_2, name: '角色二', avatar_url: 'https://cdn.test/2.webp', tags: ['纯爱'] },
      { id: CHAR_3, name: '角色三', avatar_url: 'https://cdn.test/3.webp', tags: ['御姐'] },
    ]);
    const treatmentRes = await prepareExitCardRelay(
      { userId: 'u-t', currentCharacterId: CHAR_1, isTelegramNative: true, log: fakeLog },
      {
        resolver: async () => ({
          experimentKey: EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
          variant: 'treatment',
          params: {
            enabled: true,
            min_turns: 3,
            max_turns: 25,
            display_count: 3,
            character_ids: [CHAR_1, CHAR_2, CHAR_3],
          },
          overridden: false,
        }),
        hasTriggeredMark: async () => false,
        getPlayedCharacterIds: async () => [CHAR_1],
        getRelayCards,
      }
    );
    expect(treatmentRes.eligible).toBe(true);
    expect(treatmentRes.variant).toBe('treatment');
    expect(treatmentRes.cards).toHaveLength(2);
  });

  it('persists assignment and touches user_mark only on triggered event', async () => {
    const resolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
      variant: 'control',
      params: { enabled: false },
      overridden: false,
    });
    const touchTriggeredMark = vi.fn(async () => {});

    const res = await recordExitCardRelayEvent(
      { userId: 'u-1', isTelegramNative: true, action: 'triggered' },
      { resolver, touchTriggeredMark }
    );
    expect(res).toEqual({ recorded: true, variant: 'control' });
    expect(resolver).toHaveBeenCalledWith(
      'u-1',
      EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
      expect.anything(),
      { persist: true }
    );
    expect(touchTriggeredMark).toHaveBeenCalledWith('u-1');
  });
});
