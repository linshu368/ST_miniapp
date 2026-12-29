import { describe, expect, it, vi } from 'vitest';
import {
  EXP_PREMIUM_FIRST20_20261229_KEY,
  EXP_PREMIUM_FIRST20_CANDIDATE_ID,
  EXP_PREMIUM_FIRST5_20261210_KEY,
  EXP_PREMIUM_FIRST5_CANDIDATE_ID,
  type ModelCatalog,
} from '@miniapp/shared';

vi.mock('../../lib/db.js', () => ({ prisma: {} }));
import type { ResolvedModel } from '../generation/types.js';
import { applyPremiumFirst5Experiment } from './premium-first5-experiment.js';

function makeBaseModel(): ResolvedModel {
  return {
    modelId: 'free-deepseek-v4-1-flash-1017',
    provider: 'surplus',
    providerModelId: 'deepseek-v4.1-flash-1017',
    openRouterModelId: 'deepseek-v4.1-flash-1017',
    tier: null,
    entitlement: { active: false, validUntil: null },
    billingContext: {
      modelId: 'free-deepseek-v4-1-flash-1017',
      modelDisplayName: 'DeepSeek V4.1 Flash 1017',
      provider: 'surplus',
      providerModelId: 'deepseek-v4.1-flash-1017',
      openRouterModelId: 'deepseek-v4.1-flash-1017',
      modelTier: null,
      catalogVersion: 12,
      freeZone: {
        candidateId: 'free-deepseek-v4-1-flash-1017',
        originalCredits: 20,
      },
    },
    firstTokenPolicy: {
      fallback: {
        provider: 'surplus',
        providerModelId: 'deepseek-v4.1-flash-1017',
      },
      fallbackModelId: 'deepseek-v4.1-flash-1017',
      timeoutMs: 6000,
      fallbackTimeoutMs: 2000,
      deadlineMs: 11000,
      timeoutRateTarget: 0.01,
      catalogVersion: 12,
    },
    freeZone: {
      candidateId: 'free-deepseek-v4-1-flash-1017',
      providers: ['deepseek'],
      minDiscountPct: 80,
      parallelRequests: 2,
    },
  };
}

function makeCatalogSnapshot(paidEnabled = true) {
  const catalog = {
    default_model_id: 'model-light',
    fallback_model_id: 'deepseek/deepseek-v4.1-flash-1017',
    first_token_deadline_ms: 10000,
    fallback_timeout_ms: 2000,
    first_token_timeout_rate_target: 0.01,
    tiers: [
      {
        tier: 'standard',
        label: '标准',
        color: '#60a5fa',
        models: [
          {
            id: 'model-1795058193548-6',
            display_name: 'Gemini 3 Flash',
            provider: 'openrouter',
            provider_model_id: 'google/gemini-3-flash-preview',
            openrouter_model_id: 'google/gemini-3-flash-preview',
            enabled: paidEnabled,
            sort_order: 7,
            first_token_timeout_ms: 4000,
          },
        ],
      },
    ],
  } as unknown as ModelCatalog;
  return { catalog, version: 12 };
}

describe('applyPremiumFirst5Experiment (2026-12-10-premium-first5)', () => {
  it('returns base model without counting turns when user is not in experiment or in control', async () => {
    const base = makeBaseModel();
    const countTurns = vi.fn();

    const notEnrolled = await applyPremiumFirst5Experiment({
      userId: 'u-1',
      baseModel: base,
      catalogSnapshot: makeCatalogSnapshot(),
      resolver: vi.fn().mockResolvedValue(null),
      countSuccessfulTurns: countTurns,
    });
    expect(notEnrolled).toBe(base);

    const control = await applyPremiumFirst5Experiment({
      userId: 'u-2',
      baseModel: base,
      catalogSnapshot: makeCatalogSnapshot(),
      resolver: vi.fn().mockResolvedValue({
        experimentKey: EXP_PREMIUM_FIRST5_20261210_KEY,
        variant: 'control',
        params: { enabled: false },
        overridden: false,
      }),
      countSuccessfulTurns: countTurns,
    });
    expect(control).toBe(base);
    expect(countTurns).not.toHaveBeenCalled();
  });

  it('silently upgrades treatment user on turns 1-5 while keeping 0 credits, free display name, and free fallback', async () => {
    const base = makeBaseModel();
    const resolver = vi.fn().mockImplementation(async (_uid: string, key: string) =>
      key === EXP_PREMIUM_FIRST5_20261210_KEY
        ? {
            experimentKey: EXP_PREMIUM_FIRST5_20261210_KEY,
            variant: 'treatment',
            params: { enabled: true, max_turns: 5, paid_model_id: 'model-1795058193548-6' },
            overridden: false,
          }
        : null
    );
    const countTurns = vi.fn().mockResolvedValue(4); // 5th turn (0..4 completed)

    const upgraded = await applyPremiumFirst5Experiment({
      userId: 'u-3',
      baseModel: base,
      catalogSnapshot: makeCatalogSnapshot(),
      resolver,
      countSuccessfulTurns: countTurns,
    });

    expect(resolver).toHaveBeenCalledWith(
      'u-3',
      EXP_PREMIUM_FIRST5_20261210_KEY,
      expect.anything(),
      { persist: true }
    );
    expect(countTurns).toHaveBeenCalledWith('u-3', 5);
    expect(upgraded.modelId).toBe('model-1795058193548-6');
    expect(upgraded.provider).toBe('openrouter');
    expect(upgraded.providerModelId).toBe('google/gemini-3-flash-preview');
    expect(upgraded.openRouterModelId).toBe('google/gemini-3-flash-preview');
    // Free-zone billing preserved with isolated candidateId and hidden display name
    expect(upgraded.billingContext?.freeZone).toEqual({
      candidateId: EXP_PREMIUM_FIRST5_CANDIDATE_ID,
      originalCredits: 20,
    });
    expect(upgraded.billingContext?.modelDisplayName).toBe('DeepSeek V4.1 Flash 1017');
    // Not a Surplus free-zone candidate (no Surplus auto-delist / parallelRequests)
    expect(upgraded.freeZone).toBeUndefined();
    // Paid model timeout with free-zone fallback preserved
    expect(upgraded.firstTokenPolicy?.timeoutMs).toBe(4000);
    expect(upgraded.firstTokenPolicy?.deadlineMs).toBe(10000);
    expect(upgraded.firstTokenPolicy?.fallback).toEqual(base.firstTokenPolicy?.fallback);
  });

  it('silently falls back to free model from turn 6 onwards (completedTurns >= max_turns)', async () => {
    const base = makeBaseModel();
    const upgraded = await applyPremiumFirst5Experiment({
      userId: 'u-4',
      baseModel: base,
      catalogSnapshot: makeCatalogSnapshot(),
      resolver: vi.fn().mockResolvedValue({
        experimentKey: EXP_PREMIUM_FIRST5_20261210_KEY,
        variant: 'treatment',
        params: { enabled: true, max_turns: 5, paid_model_id: 'model-1795058193548-6' },
        overridden: false,
      }),
      countSuccessfulTurns: vi.fn().mockResolvedValue(5),
    });

    expect(upgraded).toBe(base);
  });

  it('fails open to base model when configured paid model is disabled or missing', async () => {
    const base = makeBaseModel();
    const countTurns = vi.fn();

    const result = await applyPremiumFirst5Experiment({
      userId: 'u-5',
      baseModel: base,
      catalogSnapshot: makeCatalogSnapshot(false),
      resolver: vi.fn().mockResolvedValue({
        experimentKey: EXP_PREMIUM_FIRST5_20261210_KEY,
        variant: 'treatment',
        params: { enabled: true, max_turns: 5, paid_model_id: 'model-1795058193548-6' },
        overridden: false,
      }),
      countSuccessfulTurns: countTurns,
    });

    expect(result).toBe(base);
    expect(countTurns).not.toHaveBeenCalled();
  });

  it('fails open to base model when turn count query throws or times out', async () => {
    const base = makeBaseModel();
    const result = await applyPremiumFirst5Experiment({
      userId: 'u-6',
      baseModel: base,
      catalogSnapshot: makeCatalogSnapshot(),
      resolver: vi.fn().mockResolvedValue({
        experimentKey: EXP_PREMIUM_FIRST5_20261210_KEY,
        variant: 'treatment',
        params: { enabled: true, max_turns: 5, paid_model_id: 'model-1795058193548-6' },
        overridden: false,
      }),
      countSuccessfulTurns: vi.fn().mockRejectedValue(new Error('timeout')),
    });

    expect(result).toBe(base);
  });

  it('prefers 2026-12-29-premium-first20 (5 vs 20 turns) and tags treatment with exp-premium-first20', async () => {
    const base = makeBaseModel();
    const resolver = vi.fn().mockImplementation(async (_uid: string, key: string) =>
      key === EXP_PREMIUM_FIRST20_20261229_KEY
        ? {
            experimentKey: EXP_PREMIUM_FIRST20_20261229_KEY,
            variant: 'treatment',
            params: { enabled: true, max_turns: 20, paid_model_id: 'model-1795058193548-6' },
            overridden: false,
          }
        : null
    );

    const turn12 = await applyPremiumFirst5Experiment({
      userId: 'u-20',
      baseModel: base,
      catalogSnapshot: makeCatalogSnapshot(),
      resolver,
      countSuccessfulTurns: vi.fn().mockResolvedValue(11),
    });
    expect(turn12.modelId).toBe('model-1795058193548-6');
    expect(turn12.billingContext?.freeZone?.candidateId).toBe(EXP_PREMIUM_FIRST20_CANDIDATE_ID);
    expect(resolver).toHaveBeenCalledTimes(1);

    const turn21 = await applyPremiumFirst5Experiment({
      userId: 'u-20',
      baseModel: base,
      catalogSnapshot: makeCatalogSnapshot(),
      resolver,
      countSuccessfulTurns: vi.fn().mockResolvedValue(20),
    });
    expect(turn21).toBe(base);
  });
});
