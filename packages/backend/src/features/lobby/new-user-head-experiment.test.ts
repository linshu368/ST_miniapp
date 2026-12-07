import { describe, expect, it, vi } from 'vitest';
import type { FastifyBaseLogger } from 'fastify';
import { NEW_USER_HEAD_CARDS_TRACK, NewUserHeadCardsExperimentParamsSchema } from '@miniapp/shared';

vi.mock('../../platform/runtime-config.js', () => ({
  fetchRuntimeConfigEntry: vi.fn().mockResolvedValue(null),
}));

vi.mock('../../platform/experiments.js', () => ({
  resolveExperiment: vi.fn().mockResolvedValue(null),
}));

import {
  applyNewUserHeadSlate,
  findActiveHeadCardsExperimentKey,
  resolveNewUserHeadCardsExperiment,
} from './new-user-head-experiment.js';
import type { RecommendationCandidate } from './recommendation-ranking.js';

function makeCandidates(count = 15): RecommendationCandidate[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `card-${idx + 1}`,
    tags: [],
    canExplore: true,
  }));
}

function makeLogger() {
  return {
    warn: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  } as unknown as FastifyBaseLogger & { warn: ReturnType<typeof vi.fn> };
}

describe('new-user head cards persistent experiment track', () => {
  it('validates schema for control and treatment slate params', () => {
    const parsed = NewUserHeadCardsExperimentParamsSchema.safeParse({
      track: NEW_USER_HEAD_CARDS_TRACK,
      slate_label: 'diverse_r1',
      pinned_character_ids: ['card-1', 'card-9'],
      slot_overrides: { '2': 'card-11', '5': 'card-12' },
      exclude_character_ids: ['card-2', 'card-5'],
    });
    expect(parsed.success).toBe(true);

    const invalidSlot = NewUserHeadCardsExperimentParamsSchema.safeParse({
      track: NEW_USER_HEAD_CARDS_TRACK,
      slot_overrides: { '13': 'card-1' },
    });
    expect(invalidSlot.success).toBe(false);
  });

  it('auto-discovers the active head-cards experiment key and ignores other tracks', () => {
    const log = makeLogger();
    const cfg = {
      '2026-12-03-trial-72h': {
        enabled: true,
        params: { control: { trial_hours: 36 }, treatment: { trial_hours: 72 } },
      },
      '2026-12-01-head-cards': {
        enabled: false,
        params: {
          control: { track: NEW_USER_HEAD_CARDS_TRACK },
          treatment: { track: NEW_USER_HEAD_CARDS_TRACK },
        },
      },
      '2026-12-07-head-cards': {
        enabled: true,
        params: {
          control: { track: NEW_USER_HEAD_CARDS_TRACK, slate_label: 'native' },
          treatment: { track: NEW_USER_HEAD_CARDS_TRACK, slate_label: 'diverse_r1' },
        },
      },
    };
    expect(findActiveHeadCardsExperimentKey(cfg, log)).toBe('2026-12-07-head-cards');
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('picks newest key deterministically and warns when multiple head-cards tracks are enabled', () => {
    const log = makeLogger();
    const cfg = {
      '2026-12-07-head-cards': {
        enabled: true,
        params: { control: { track: NEW_USER_HEAD_CARDS_TRACK }, treatment: {} },
      },
      '2026-12-14-head-cards': {
        enabled: true,
        params: { control: {}, treatment: { track: NEW_USER_HEAD_CARDS_TRACK } },
      },
    };
    expect(findActiveHeadCardsExperimentKey(cfg, log)).toBe('2026-12-14-head-cards');
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('skips RPC completely when no head-cards experiment is enabled', async () => {
    const log = makeLogger();
    const resolver = vi.fn();
    const result = await resolveNewUserHeadCardsExperiment('user-1', log, {
      fetchConfig: async () => ({
        value: {
          '2026-12-07-head-cards': {
            enabled: false,
            params: { control: { track: NEW_USER_HEAD_CARDS_TRACK }, treatment: {} },
          },
        },
        textValue: null,
        version: 1,
      }),
      resolver,
    });
    expect(result).toBeNull();
    expect(resolver).not.toHaveBeenCalled();
  });

  it('calls resolveExperiment with persist=true when an active key is discovered', async () => {
    const log = makeLogger();
    const resolver = vi.fn().mockResolvedValue({
      experimentKey: '2026-12-07-head-cards',
      variant: 'treatment',
      params: {
        track: NEW_USER_HEAD_CARDS_TRACK,
        slate_label: 'diverse_r1',
        slot_overrides: { '2': 'card-9' },
      },
      overridden: false,
    });
    const result = await resolveNewUserHeadCardsExperiment('user-1', log, {
      fetchConfig: async () => ({
        value: {
          '2026-12-07-head-cards': {
            enabled: true,
            params: {
              control: { track: NEW_USER_HEAD_CARDS_TRACK },
              treatment: { track: NEW_USER_HEAD_CARDS_TRACK, slot_overrides: { '2': 'card-9' } },
            },
          },
        },
        textValue: null,
        version: 2,
      }),
      resolver,
    });
    expect(resolver).toHaveBeenCalledWith(
      'user-1',
      '2026-12-07-head-cards',
      NewUserHeadCardsExperimentParamsSchema,
      { persist: true }
    );
    expect(result?.variant).toBe('treatment');
    expect(result?.params.slate_label).toBe('diverse_r1');
  });

  it('applies partial slot_overrides and exclude_character_ids without duplicates or lost cards', () => {
    const candidates = makeCandidates(14);
    const fallbackOrder = candidates.map((c) => c.id);
    const ordered = applyNewUserHeadSlate(candidates, fallbackOrder, {
      track: NEW_USER_HEAD_CARDS_TRACK,
      slot_overrides: { '2': 'card-11', '5': 'card-12' },
      exclude_character_ids: ['card-2', 'card-5'],
    });

    expect(ordered).toHaveLength(14);
    expect(new Set(ordered).size).toBe(14);
    expect(ordered[0]).toBe('card-1');
    expect(ordered[1]).toBe('card-11');
    expect(ordered[4]).toBe('card-12');
    // Excluded cards are moved out of the top-12 head into the tail
    expect(ordered.slice(0, 12)).not.toContain('card-2');
    expect(ordered.slice(0, 12)).not.toContain('card-5');
    expect(ordered.slice(12)).toEqual(['card-2', 'card-5']);
  });

  it('applies pinned_character_ids and gracefully skips private or deleted character IDs', () => {
    const candidates = makeCandidates(8);
    const fallbackOrder = candidates.map((c) => c.id);
    const ordered = applyNewUserHeadSlate(candidates, fallbackOrder, {
      track: NEW_USER_HEAD_CARDS_TRACK,
      pinned_character_ids: ['card-6', 'deleted-card-999', 'card-6', 'card-4'],
      slot_overrides: { '3': 'missing-card-888', '4': 'card-8' },
    });

    expect(ordered).toHaveLength(8);
    expect(new Set(ordered).size).toBe(8);
    expect(ordered.slice(0, 5)).toEqual(['card-6', 'card-4', 'card-1', 'card-8', 'card-2']);
  });
});
