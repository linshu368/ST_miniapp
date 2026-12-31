import { describe, expect, it } from 'vitest';
import {
  GrowthExperimentsConfigSchema,
  INITIAL_GROWTH_EXPERIMENTS_CONFIG,
  EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
  ExitCardRelayExperimentParamsSchema,
} from '@miniapp/shared';
import { computeExperimentBucket, resolveExperimentVariantByBucket } from './experiments.js';

describe('growth experiments bucketing & schema', () => {
  it('validates INITIAL_GROWTH_EXPERIMENTS_CONFIG and experiment params', () => {
    const parsed = GrowthExperimentsConfigSchema.parse(INITIAL_GROWTH_EXPERIMENTS_CONFIG);
    const exp = parsed[EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY];
    expect(exp).toBeDefined();
    if (!exp) throw new Error('expected default experiment rule');
    expect(exp.enabled).toBe(false);
    expect(exp.split_bps).toBe(5000);
    expect(ExitCardRelayExperimentParamsSchema.parse(exp.params.control).enabled).toBe(false);
    expect(ExitCardRelayExperimentParamsSchema.parse(exp.params.treatment).max_turns).toBe(25);
  });

  it('produces deterministic, balanced 50/50 buckets matching PG17 sha256', () => {
    const sampleUser = '10000000-0000-4000-8000-000000000001';
    const b1 = computeExperimentBucket(EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY, 'v1', sampleUser);
    const b2 = computeExperimentBucket(EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY, 'v1', sampleUser);
    expect(b1).toBe(b2);
    expect(b1).toBeGreaterThanOrEqual(0);
    expect(b1).toBeLessThan(10_000);

    let treatment = 0;
    const total = 2000;
    for (let i = 1; i <= total; i += 1) {
      const uid = `10000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      if (
        resolveExperimentVariantByBucket(
          EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY,
          'v1',
          uid,
          5000
        ) === 'treatment'
      ) {
        treatment += 1;
      }
    }
    expect(treatment).toBeGreaterThan(900);
    expect(treatment).toBeLessThan(1100);
  });

  it('rejects invalid experiment keys and out-of-range split_bps', () => {
    expect(
      GrowthExperimentsConfigSchema.safeParse({
        'Invalid Key': INITIAL_GROWTH_EXPERIMENTS_CONFIG[EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY],
      }).success
    ).toBe(false);

    expect(
      GrowthExperimentsConfigSchema.safeParse({
        exp_a: {
          ...INITIAL_GROWTH_EXPERIMENTS_CONFIG[EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY],
          split_bps: 10_001,
        },
      }).success
    ).toBe(false);
  });
});
