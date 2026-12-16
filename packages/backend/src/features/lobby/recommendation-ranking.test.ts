import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOBBY_RANKING_PARAMS,
  DEFAULT_LOBBY_ROTATION_CONFIG,
  LobbyRankingParamsSchema,
  LobbyRecommendationExposuresSchema,
  LobbyRecommendationDataSchema,
  LobbyRecommendationRequestSchema,
  LobbyRotationConfigSchema,
} from '@miniapp/shared';
import {
  buildNewUserOrder,
  buildRecommendationOrder,
  effectiveCardQuality,
  explorationPriorityWeight,
  exposureWeight,
  isNewUserFixedHeadWindow,
  QUALIFIED_QUALITY_VERSION,
  QUALIFIED_V2_QUALITY_VERSION,
  ucbMatureQualityScore,
  type BuildRecommendationInput,
} from './recommendation-ranking.js';

const now = Date.parse('2026-11-02T00:00:00.000Z');
const day = 86_400_000;
function input(count = 30): BuildRecommendationInput {
  const candidates = Array.from({ length: count }, (_, i) => ({
    id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    tags: [`genre-${i % 5}`],
    canExplore: true,
  }));
  return {
    candidates,
    snapshot: {
      minSample: 20,
      scores: new Map(
        candidates.map((c) => [
          c.id,
          {
            score: 80,
            sampleSize: 30,
            qualityVersion: QUALIFIED_QUALITY_VERSION,
            trustedAt: now,
            trustedScore: 80,
            trustedSampleSize: 30,
          },
        ])
      ),
    },
    config: { ...DEFAULT_LOBBY_ROTATION_CONFIG, enabled: true, rollout_percent: 100 },
    exposures: new Map(),
    recent: [],
    now,
    seed: 15,
  };
}

describe('personal quality rotation', () => {
  it('keeps at most two adjacent repeats with 22 qualified candidates', () => {
    const base = input(22);
    for (let seed = 1; seed <= 100; seed++) {
      const first = buildRecommendationOrder({ ...base, seed });
      const next = buildRecommendationOrder({
        ...base,
        seed: seed + 1,
        recent: [{ id: 'previous', characterIds: first.headIds }],
      });
      expect(next.headIds).toHaveLength(12);
      expect(next.headIds.filter((id) => first.headIds.includes(id)).length).toBeLessThanOrEqual(2);
      expect(new Set(next.characterIds).size).toBe(22);
      expect(next.degraded).toBe(false);
    }
  });

  it('puts strongest cards first and places the two exploration slots at Screen 2 (Pos 8) and Screen 3 (Pos 12)', () => {
    const base = input(30);
    base.candidates.forEach((c, i) => {
      const stat = base.snapshot!.scores.get(c.id)!;
      if (i >= 20) {
        stat.sampleSize = 0;
        stat.trustedScore = undefined;
        stat.trustedAt = undefined;
      } else if (i >= 8) {
        stat.score = 55;
        stat.trustedScore = 55;
      }
    });
    const result = buildRecommendationOrder(base);
    expect(
      result.headIds.slice(0, 4).every((id) => base.snapshot!.scores.get(id)!.score >= 70)
    ).toBe(true);
    const matureSlots = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10];
    const exploreSlots = [7, 11];
    expect(
      matureSlots.every((idx) => base.snapshot!.scores.get(result.headIds[idx]!)!.sampleSize >= 20)
    ).toBe(true);
    expect(
      exploreSlots.every((idx) => base.snapshot!.scores.get(result.headIds[idx]!)!.sampleSize === 0)
    ).toBe(true);
  });

  it('reports limited quality inventory instead of duplicating cards or promising the repeat limit', () => {
    const base = input(8);
    const first = buildRecommendationOrder(base);
    const next = buildRecommendationOrder({
      ...base,
      recent: [{ id: 'previous', characterIds: first.headIds }],
    });
    expect(next.characterIds).toHaveLength(8);
    expect(new Set(next.characterIds).size).toBe(8);
    expect(next.degraded).toBe(true);
  });

  it('falls back when reliable inventory cannot support the head without exceeding exploration slots', () => {
    const base = input(30);
    for (const c of base.candidates.slice(8)) {
      base.snapshot!.scores.set(c.id, {
        score: 50,
        sampleSize: 0,
        qualityVersion: QUALIFIED_QUALITY_VERSION,
      });
    }
    const result = buildRecommendationOrder(base);
    expect(result.degraded).toBe(true);
    expect(result.characterIds).toEqual(base.candidates.map((c) => c.id));
    base.fallbackOrder = [...base.candidates.map((c) => c.id)].reverse();
    expect(buildRecommendationOrder(base).characterIds).toEqual(base.fallbackOrder);
  });

  it('cools exposed cards sharply, compounds multi-batch fatigue, and never lets seen cards outrank unseen ones', () => {
    expect(exposureWeight(undefined, now, true)).toBe(1);
    expect(exposureWeight(now, now, true)).toBe(0.08);
    expect(exposureWeight(now - 2 * day, now, true)).toBe(0.08);
    expect(exposureWeight(now - 6 * day, now, true)).toBeGreaterThan(0.08);
    expect(exposureWeight(now - 6 * day, now, true)).toBeLessThan(0.55);
    expect(exposureWeight(now - 10 * day, now, true)).toBeCloseTo(0.55, 5);
    expect(exposureWeight(now - 60 * day, now, true)).toBeCloseTo(0.85, 5);
    expect(exposureWeight(now - 60 * day, now, false)).toBeCloseTo(0.85, 5);
    expect(exposureWeight(now - 60 * day, now, true, 3)).toBeLessThan(0.5);
  });

  it('keeps qualified historical quality during a quiet period, but only explores expired evidence', () => {
    const base = input(14);
    const recentHistory = base.candidates[12]!.id;
    const expired = base.candidates[13]!.id;
    base.snapshot!.scores.set(recentHistory, {
      score: 50,
      sampleSize: 0,
      qualityVersion: QUALIFIED_QUALITY_VERSION,
      trustedScore: 90,
      trustedAt: now - 60 * day,
    });
    // Even if the whole job has not run again, an old mature n must not masquerade as fresh evidence.
    base.snapshot!.scores.set(expired, {
      score: 99,
      sampleSize: 40,
      qualityVersion: QUALIFIED_QUALITY_VERSION,
      trustedScore: 99,
      trustedAt: now - 91 * day,
    });
    const result = buildRecommendationOrder(base);
    // 历史质量仍可信：进的是成熟质量位，而不是第 8/12 位两个探索位
    const position = result.headIds.indexOf(recentHistory);
    expect(position).toBeGreaterThanOrEqual(0);
    expect([7, 11]).not.toContain(position);
    expect([7, 11]).toContain(result.headIds.indexOf(expired));
  });

  it('never replaces current poor evidence with an old high score', () => {
    const base = input(20);
    const bad = base.candidates[0]!.id;
    base.snapshot!.scores.set(bad, {
      score: 10,
      sampleSize: 40,
      qualityVersion: QUALIFIED_QUALITY_VERSION,
      trustedScore: 95,
      trustedAt: now,
    });
    expect(buildRecommendationOrder(base).headIds).not.toContain(bad);
  });

  it('decays zombie high scores under partial poor evidence without inflating proven bad cards', () => {
    // n_c=19/20 degraded from trusted 76.77 to current 13.54 -> 16.70 (<40, out of reliable & explore)
    expect(
      effectiveCardQuality(
        {
          score: 13.54,
          sampleSize: 19,
          qualityVersion: QUALIFIED_QUALITY_VERSION,
          trustedScore: 76.77,
          trustedAt: now - 30 * day,
        },
        20,
        now
      )
    ).toBe(16.7);

    // n_c=11/20 degraded from trusted 81.88 to current 35.11 -> 56.16 (demoted out of >=70 top tier)
    expect(
      effectiveCardQuality(
        {
          score: 35.11,
          sampleSize: 11,
          qualityVersion: QUALIFIED_QUALITY_VERSION,
          trustedScore: 81.88,
          trustedAt: now - 25 * day,
        },
        20,
        now
      )
    ).toBe(56.16);

    // Proven bad card (trusted 6.25) with n_c=1 prior-shrunk score 47.72 stays capped at 6.25
    expect(
      effectiveCardQuality(
        {
          score: 47.72,
          sampleSize: 1,
          qualityVersion: QUALIFIED_QUALITY_VERSION,
          trustedScore: 6.25,
          trustedAt: now - 15 * day,
        },
        20,
        now
      )
    ).toBe(6.25);

    const base = input(20);
    const zombieDropOut = base.candidates[0]!.id;
    const zombieDemoteFromTop = base.candidates[1]!.id;
    base.snapshot!.scores.set(zombieDropOut, {
      score: 13.54,
      sampleSize: 19,
      qualityVersion: QUALIFIED_QUALITY_VERSION,
      trustedScore: 76.77,
      trustedAt: now - 30 * day,
    });
    base.snapshot!.scores.set(zombieDemoteFromTop, {
      score: 35.11,
      sampleSize: 11,
      qualityVersion: QUALIFIED_QUALITY_VERSION,
      trustedScore: 81.88,
      trustedAt: now - 25 * day,
    });
    for (let seed = 1; seed <= 30; seed++) {
      const order = buildRecommendationOrder({ ...base, seed });
      // Degraded below 40: neither selected as reliable nor rewarded with an exploration slot
      expect(order.headIds).not.toContain(zombieDropOut);
      // Demoted below 70: never occupies the first 4 top-tier slots when genuine >=70 inventory exists
      expect(order.headIds.slice(0, 4)).not.toContain(zombieDemoteFromTop);
    }
  });

  it('does not bootstrap trusted quality from old unqualified scores', () => {
    const base = input(30);
    for (const stat of base.snapshot!.scores.values()) stat.qualityVersion = undefined;
    const result = buildRecommendationOrder(base);
    expect(result.degraded).toBe(true);
    expect(result.characterIds).toEqual(base.candidates.map((c) => c.id));
    expect(buildRecommendationOrder({ ...base, snapshot: null }).characterIds).toEqual(
      result.characterIds
    );
  });

  it('is deterministic for a request ID and uses randomness only within the constraints', () => {
    const base = input();
    expect(buildRecommendationOrder(base)).toEqual(buildRecommendationOrder(base));
    expect(buildRecommendationOrder({ ...base, seed: 198 }).headIds).not.toEqual(
      buildRecommendationOrder(base).headIds
    );
  });

  it('uses qualified-v2 n_eff directly and completely ignores legacy trustedScore/trustedAt', () => {
    // Mature v2 card (n_eff = 10.5 >= 8) returns score directly even without trustedAt/trustedScore
    expect(
      effectiveCardQuality(
        {
          score: 78.4,
          sampleSize: 10.5,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        },
        8,
        now
      )
    ).toBe(78.4);

    // Mature low-score v2 card (n_eff = 9 >= 8, score = 22) is NOT rescued by stale trustedScore = 95
    expect(
      effectiveCardQuality(
        {
          score: 22,
          sampleSize: 9,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
          trustedScore: 95,
          trustedAt: now,
        },
        8,
        now
      )
    ).toBe(22);

    // Under-sampled v2 card (n_eff = 4.2 < 8) returns null (eligible for explore) and NEVER falls back to trustedScore = 95
    expect(
      effectiveCardQuality(
        {
          score: 51,
          sampleSize: 4.2,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
          trustedScore: 95,
          trustedAt: now,
        },
        8,
        now
      )
    ).toBeNull();

    const base = input(24);
    base.snapshot!.minSample = 8;
    base.candidates.forEach((c, idx) => {
      if (idx < 6) {
        base.snapshot!.scores.set(c.id, {
          score: 82,
          sampleSize: 14,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        });
      } else if (idx < 16) {
        base.snapshot!.scores.set(c.id, {
          score: 58,
          sampleSize: 9.5,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        });
      } else if (idx < 20) {
        // Mature bad v2 card with old trustedScore=99: must not enter head reliable OR explore slots
        base.snapshot!.scores.set(c.id, {
          score: 24,
          sampleSize: 11,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
          trustedScore: 99,
          trustedAt: now,
        });
      } else {
        // Under-sampled v2 card (n_eff < 8): allowed ONLY in the 2 exploration slots
        base.snapshot!.scores.set(c.id, {
          score: 48,
          sampleSize: 3.1,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
          trustedScore: 99,
          trustedAt: now,
        });
      }
    });

    const order = buildRecommendationOrder(base);
    expect(order.degraded).toBe(false);
    expect(order.headIds).toHaveLength(12);
    // First 4 slots must all be >= 70 top-tier v2 cards
    expect(
      order.headIds.slice(0, 4).every((id) => base.snapshot!.scores.get(id)!.score >= 70)
    ).toBe(true);
    // 10 mature slots ([0..6, 8..10]) must all be mature v2 cards (n_eff >= 8, score >= 40)
    expect(
      [0, 1, 2, 3, 4, 5, 6, 8, 9, 10].every(
        (idx) => base.snapshot!.scores.get(order.headIds[idx]!)!.sampleSize >= 8
      )
    ).toBe(true);
    // Pos 8 (idx 7) and Pos 12 (idx 11) are exploration slots filled by under-sampled v2 cards (n_eff < 8)
    expect(
      [7, 11].every((idx) => base.snapshot!.scores.get(order.headIds[idx]!)!.sampleSize < 8)
    ).toBe(true);
    // Mature poor v2 cards (idx 16..19) never appear anywhere in the 12-card head
    for (const poor of base.candidates.slice(16, 20)) {
      expect(order.headIds).not.toContain(poor.id);
    }
  });

  it('prioritizes fresh & high-potential UCB sprouts in exploration slots and lifts newly graduated rising stars without inflating poor cards', () => {
    // 1. Small-sample UCB anti-shrinkage lift: helps newly graduated good cards (>52), 0 lift for <=52 or high-n cards
    const risingGraduated = ucbMatureQualityScore(
      {
        score: 66.8,
        sampleSize: 8.4,
        scoreSd: 26,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      },
      8
    );
    expect(risingGraduated).toBeGreaterThanOrEqual(70); // Can compete in >=70 top-tier slots!
    expect(
      ucbMatureQualityScore(
        {
          score: 74,
          sampleSize: 32,
          scoreSd: 21,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        },
        8
      )
    ).toBe(74); // Established >28 n_eff card gets 0 extra boost
    expect(
      ucbMatureQualityScore(
        {
          score: 46,
          sampleSize: 8.5,
          scoreSd: 26,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        },
        8
      )
    ).toBe(46); // Mediocre/bad card gets strictly 0 inflation

    // 2. Exploration slot weighting: fresh sprout >> stagnant >30d cold card, and unattended/early-flop excluded
    const freshSproutCandidate = {
      id: '20000000-0000-4000-8000-000000000001',
      tags: ['fresh'],
      canExplore: true,
      listedAtMs: now - 3 * day,
    };
    const stagnantColdCandidate = {
      id: '20000000-0000-4000-8000-000000000002',
      tags: ['old'],
      canExplore: true,
      listedAtMs: now - 65 * day,
    };
    const sproutWeight = explorationPriorityWeight(
      freshSproutCandidate,
      {
        score: 68,
        sampleSize: 3.5,
        exposureNEff: 18,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      },
      now
    );
    const stagnantWeight = explorationPriorityWeight(
      stagnantColdCandidate,
      {
        score: 48,
        sampleSize: 0.6,
        exposureNEff: 70,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      },
      now
    );
    expect(sproutWeight / stagnantWeight).toBeGreaterThan(30);

    // 3. Full rotation simulation: 12 mature cards + 1 fresh sprout + 20 stagnant old cold cards + 1 unattended + 1 early flop
    const base = input(35);
    base.snapshot!.minSample = 8;
    const sproutId = base.candidates[12]!.id;
    const unattendedId = base.candidates[13]!.id;
    const earlyFlopId = base.candidates[14]!.id;

    base.candidates.forEach((c, idx) => {
      if (idx < 12) {
        base.snapshot!.scores.set(c.id, {
          score: 76,
          sampleSize: 20,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        });
      } else if (idx === 12) {
        (c as { listedAtMs?: number }).listedAtMs = now - 2 * day;
        base.snapshot!.scores.set(c.id, {
          score: 69,
          sampleSize: 4.2,
          exposureNEff: 22,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        });
      } else if (idx === 13) {
        (c as { listedAtMs?: number }).listedAtMs = now - 40 * day;
        base.snapshot!.scores.set(c.id, {
          score: 45,
          sampleSize: 0,
          exposureNEff: 210,
          isUnattended: true,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        });
      } else if (idx === 14) {
        (c as { listedAtMs?: number }).listedAtMs = now - 5 * day;
        base.snapshot!.scores.set(c.id, {
          score: 26,
          sampleSize: 5.1,
          exposureNEff: 30,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        });
      } else {
        (c as { listedAtMs?: number }).listedAtMs = now - 75 * day;
        base.snapshot!.scores.set(c.id, {
          score: 49,
          sampleSize: 0.4,
          exposureNEff: 65,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        });
      }
    });

    let sproutHits = 0;
    for (let seed = 1; seed <= 80; seed++) {
      const order = buildRecommendationOrder({ ...base, seed });
      expect(order.headIds).not.toContain(unattendedId);
      expect(order.headIds).not.toContain(earlyFlopId);
      if (order.headIds.includes(sproutId)) sproutHits += 1;
    }
    // Despite 20 competing stagnant old cards, the single fresh high-potential sprout captures the majority of batches!
    expect(sproutHits).toBeGreaterThan(50);
  });

  it('rotates veteran front screens dynamically across head AND upper tail, down-weighting exposed, already-chatted, and single-creator cards', () => {
    const dominantCreator = '90000000-0000-4000-8000-000000000001';
    const base = input(48);
    base.snapshot!.minSample = 8;

    const exposedTopIds = new Set(base.candidates.slice(0, 6).map((c) => c.id));
    const chattedTopIds = new Set(base.candidates.slice(6, 10).map((c) => c.id));
    const freshTopIds = new Set(base.candidates.slice(10, 26).map((c) => c.id));

    base.candidates.forEach((c, idx) => {
      if (idx < 6) {
        // 6 ultra-high-score (92) cards that the veteran ALREADY saw 12 hours ago across 2 batches
        base.snapshot!.scores.set(c.id, {
          score: 92,
          sampleSize: 40,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        });
      } else if (idx < 10) {
        // 4 ultra-high-score (90) cards that the veteran ALREADY chatted with
        base.snapshot!.scores.set(c.id, {
          score: 90,
          sampleSize: 35,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        });
      } else if (idx < 26) {
        // 16 unseen strong cards (73-84), first 8 owned by the same prolific UGC creator
        if (idx < 18) (c as { creatorId?: string }).creatorId = dominantCreator;
        base.snapshot!.scores.set(c.id, {
          score: 84 - (idx - 10) * 0.6,
          sampleSize: 18,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        });
      } else if (idx < 38) {
        // 12 unseen borderline 42-pt cards (should not drown out 73-84 cards)
        base.snapshot!.scores.set(c.id, {
          score: 42,
          sampleSize: 15,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        });
      } else {
        // 10 fresh rising cold cards
        (c as { listedAtMs?: number }).listedAtMs = now - 3 * day;
        base.snapshot!.scores.set(c.id, {
          score: 62,
          sampleSize: 2.5,
          exposureNEff: 15,
          qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
        });
      }
    });

    const exposures = new Map([...exposedTopIds].map((id) => [id, now - 0.5 * day]));
    const exposureCounts = new Map([...exposedTopIds].map((id) => [id, 2]));

    const firstPositions = new Set<string>();
    let freshPos1Hits = 0;
    let totalExposedOrChattedInFirstFiveScreens = 0;
    let totalDominantCreatorInHead = 0;

    for (let seed = 1; seed <= 30; seed++) {
      const order = buildRecommendationOrder({
        ...base,
        exposures,
        exposureCounts,
        experienced: chattedTopIds,
        seed,
      });
      firstPositions.add(order.headIds[0]!);
      if (freshTopIds.has(order.headIds[0]!)) freshPos1Hits += 1;

      // Check first 5 screens (Pos 1..20 — covering BOTH Head 1..12 AND Upper Tail 13..20!):
      // Exposed 92-pt and already-chatted 90-pt cards must yield to unseen 73-84 good cards!
      const firstFiveScreens = order.characterIds.slice(0, 20);
      totalExposedOrChattedInFirstFiveScreens += firstFiveScreens.filter(
        (id) => exposedTopIds.has(id) || chattedTopIds.has(id)
      ).length;

      totalDominantCreatorInHead += order.headIds.filter((id) => {
        const idx = base.candidates.findIndex((c) => c.id === id);
        return idx >= 10 && idx < 18;
      }).length;
    }

    // 1. Pos 1 dynamically rotates across many distinct unseen 70+ cards instead of freezing 1 card
    expect(firstPositions.size).toBeGreaterThanOrEqual(6);
    expect(freshPos1Hits).toBeGreaterThanOrEqual(24);

    // 2. Across 20 front slots (5 screens), exposed + chatted cards occupy < 2.5 slots on average (vs 10/10 under static order!)
    expect(totalExposedOrChattedInFirstFiveScreens / 30).toBeLessThan(2.5);

    // 3. Prolific single creator (owning half of the unseen top cards) is damped well below monopolizing the 10 mature head slots
    expect(totalDominantCreatorInHead / 30).toBeLessThan(5.2);
  });

  it('down-weights low-retention mature cards out of front screens and strips newcomer boost from early weak-retention cold cards', () => {
    const base = input(24);
    base.snapshot!.minSample = 8;

    // 0..11: 12 solid mature cards with healthy retention (score 52, depthScore 58)
    for (let i = 0; i < 12; i++) {
      base.snapshot!.scores.set(base.candidates[i]!.id, {
        score: 52,
        sampleSize: 16,
        depthScore: 58,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      });
    }
    // 12..15: 4 mature cards with identical total score (52) but borderline weak retention (depthScore 35)
    const borderlineRetentionIds = new Set(base.candidates.slice(12, 16).map((c) => c.id));
    for (let i = 12; i < 16; i++) {
      base.snapshot!.scores.set(base.candidates[i]!.id, {
        score: 52,
        sampleSize: 16,
        depthScore: 35,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      });
    }
    // 16..17: 2 cover/favorite-carried mature cards (score 47 >= 40) with verified poor retention (depthScore 27 < 34)
    const poorRetentionMatureIds = new Set(base.candidates.slice(16, 18).map((c) => c.id));
    for (let i = 16; i < 18; i++) {
      base.snapshot!.scores.set(base.candidates[i]!.id, {
        score: 47,
        sampleSize: 18,
        depthScore: 27,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      });
    }
    // 18..20: 3 fresh <=4d cold cards that already showed weak early retention (sampleSize 3.2, depthScore 26 < 38)
    const earlyWeakCold = base.candidates.slice(18, 21);
    for (const c of earlyWeakCold) {
      (c as { listedAtMs?: number }).listedAtMs = now - 4 * day;
      base.snapshot!.scores.set(c.id, {
        score: 46,
        sampleSize: 3.2,
        depthScore: 26,
        exposureNEff: 20,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      });
    }
    // 21..23: 3 fresh <=4d cold cards with promising early retention (sampleSize 2.2, depthScore 64)
    const promisingFreshCold = base.candidates.slice(21, 24);
    for (const c of promisingFreshCold) {
      (c as { listedAtMs?: number }).listedAtMs = now - 4 * day;
      base.snapshot!.scores.set(c.id, {
        score: 58,
        sampleSize: 2.2,
        depthScore: 64,
        exposureNEff: 20,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      });
    }

    let healthyPerCardHeadHits = 0;
    let borderlinePerCardHeadHits = 0;
    let promisingExploreHits = 0;
    let earlyWeakExploreHits = 0;

    for (let seed = 1; seed <= 40; seed++) {
      const order = buildRecommendationOrder({ ...base, seed });
      // Poor-retention mature cards (depthScore 27 < 34) never enter the 12-card head and sink behind the front 3:1 reliable stream
      for (const poorId of poorRetentionMatureIds) {
        expect(order.headIds).not.toContain(poorId);
        expect(order.characterIds.indexOf(poorId)).toBeGreaterThanOrEqual(19);
      }
      healthyPerCardHeadHits +=
        order.headIds.filter((id) => base.candidates.slice(0, 12).some((c) => c.id === id)).length /
        12;
      borderlinePerCardHeadHits +=
        order.headIds.filter((id) => borderlineRetentionIds.has(id)).length / 4;
      promisingExploreHits += order.headIds.filter((id) =>
        promisingFreshCold.some((c) => c.id === id)
      ).length;
      earlyWeakExploreHits += order.headIds.filter((id) =>
        earlyWeakCold.some((c) => c.id === id)
      ).length;
    }

    expect(healthyPerCardHeadHits).toBeGreaterThan(borderlinePerCardHeadHits * 1.6);
    expect(promisingExploreHits).toBeGreaterThan(earlyWeakExploreHits * 4);
  });
});

describe('rotation consumer contracts', () => {
  it('keeps old managed ranking configurations valid and defaults automatic rotation to 12h', () => {
    expect(LobbyRankingParamsSchema.safeParse(DEFAULT_LOBBY_RANKING_PARAMS).success).toBe(true);
    expect(DEFAULT_LOBBY_ROTATION_CONFIG.interval_hours).toBe(12);
    expect(DEFAULT_LOBBY_ROTATION_CONFIG.enabled).toBe(true);
    expect(DEFAULT_LOBBY_ROTATION_CONFIG.rollout_percent).toBe(100);
    expect(
      LobbyRotationConfigSchema.safeParse({
        ...DEFAULT_LOBBY_ROTATION_CONFIG,
        exploration_count: 3,
      }).success
    ).toBe(false);
  });
  it('accepts legacy gate fields without limiting rotation or changing ranking parameters', () => {
    const parsed = LobbyRankingParamsSchema.parse({
      ...DEFAULT_LOBBY_RANKING_PARAMS,
      rotation: {
        ...DEFAULT_LOBBY_ROTATION_CONFIG,
        enabled: false,
        rollout_percent: 10,
        interval_hours: 24,
        max_repeat: 1,
        exploration_count: 1,
      },
    });
    expect(parsed.rotation).toEqual({
      enabled: true,
      rollout_percent: 100,
      interval_hours: 24,
      max_repeat: 1,
      exploration_count: 1,
    });
  });
  it('accepts legacy batches and rejects a partially loaded or reordered head', () => {
    const head_ids = [
      '10000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000002',
    ];
    const batch = {
      enabled: true,
      degraded: false,
      batch_id: null,
      generated_at: null,
      expires_at: null,
      previous_batch_id: null,
      character_ids: head_ids,
      head_ids,
    };
    const head_cards = head_ids.map((id) => ({
      id,
      name: '角色',
      description: '',
      avatar_url: '',
      personality_tags: [],
      author_name: '',
      is_featured: false,
    }));
    expect(LobbyRecommendationDataSchema.safeParse(batch).success).toBe(true);
    expect(LobbyRecommendationDataSchema.safeParse({ ...batch, head_cards }).success).toBe(true);
    expect(
      LobbyRecommendationDataSchema.safeParse({ ...batch, head_cards: head_cards.slice(1) }).success
    ).toBe(false);
    expect(
      LobbyRecommendationDataSchema.safeParse({ ...batch, head_cards: [...head_cards].reverse() })
        .success
    ).toBe(false);
  });
  it('rejects caller-selected identity, invalid request IDs, and unbounded exposure arrays', () => {
    const id = input().candidates[0]!.id;
    expect(
      LobbyRecommendationRequestSchema.safeParse({ action: 'refresh', request_id: id, user_id: id })
        .success
    ).toBe(false);
    expect(
      LobbyRecommendationRequestSchema.safeParse({ action: 'refresh', request_id: 'bad' }).success
    ).toBe(false);
    expect(
      LobbyRecommendationExposuresSchema.safeParse({
        batch_id: id,
        character_ids: Array(41).fill(id),
      }).success
    ).toBe(false);
  });
});

describe('new user fixed head', () => {
  const created = '2026-11-01T00:00:00.000Z';
  const at = (days: number) => Date.parse(created) + days * day;

  it('covers the first 7 days after registration only', () => {
    expect(isNewUserFixedHeadWindow(created, at(0))).toBe(true);
    expect(isNewUserFixedHeadWindow(created, at(7) - 1)).toBe(true);
    expect(isNewUserFixedHeadWindow(created, at(7))).toBe(false);
  });

  it('falls back to the normal strategy without a valid registration time', () => {
    expect(isNewUserFixedHeadWindow(undefined, at(1))).toBe(false);
    expect(isNewUserFixedHeadWindow('not-a-date', at(1))).toBe(false);
  });

  it('uses the given quality order for the 12-card head and never marks it degraded', () => {
    const { candidates } = input(30);
    const fixed = [...candidates].reverse().map((c) => c.id);
    const order = buildNewUserOrder(candidates, fixed);
    expect(order.headIds).toEqual(fixed.slice(0, 12));
    expect(order.characterIds).toHaveLength(30);
    expect(order.degraded).toBe(false);
  });

  it('drops hidden ids and appends candidates missing from the fixed order', () => {
    const { candidates } = input(14);
    const hidden = '99999999-0000-4000-8000-000000000000';
    const order = buildNewUserOrder(candidates, [hidden, candidates[3]!.id]);
    expect(order.characterIds).not.toContain(hidden);
    expect(order.characterIds[0]).toBe(candidates[3]!.id);
    expect(order.characterIds).toHaveLength(14);
  });
});
