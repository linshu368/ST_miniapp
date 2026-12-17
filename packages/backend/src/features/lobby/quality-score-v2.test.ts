import {
  DEFAULT_LOBBY_QUALITY_V2_CONFIG,
  DEFAULT_LOBBY_RANKING_PARAMS,
  LobbyRankingParamsSchema,
  resolveQualityV2Config,
  type LobbyQualityV2Config,
} from '@miniapp/shared';
import { describe, expect, it } from 'vitest';
import {
  anchorUnitScore,
  betaPosterior,
  computeQualityV2Scores,
  normalCdf,
  wilsonUpper90,
  type RawCardQualityV2Stats,
} from './quality-score-v2.js';

const CFG = DEFAULT_LOBBY_QUALITY_V2_CONFIG;

function rawCard(
  overrides: Partial<RawCardQualityV2Stats> & { characterId: string }
): RawCardQualityV2Stats {
  return {
    rawTalkUsers: 0,
    rawReturnUsers: 0,
    cumulativeVetEvidence: 0,
    expN: 0,
    expK: 0,
    roomN: 0,
    roomK: 0,
    talkN: 0,
    survive5K: 0,
    deep20K: 0,
    logDepthK: 0,
    retN: 0,
    retK: 0,
    favK: 0,
    stardustK: 0,
    talkerCompositeSum: 0,
    talkerCompositeSqSum: 0,
    ...overrides,
  };
}

describe('quality-score-v2 primitives & contract', () => {
  it('validates default quality_v2 config (10/65/25 retention-first weights) and resolves defaults when omitted', () => {
    expect(CFG.attraction_weight).toBe(0.1);
    expect(CFG.depth_weight).toBe(0.65);
    expect(CFG.value_weight).toBe(0.25);
    expect(resolveQualityV2Config(DEFAULT_LOBBY_RANKING_PARAMS)).toEqual(CFG);
    const parsed = LobbyRankingParamsSchema.safeParse({
      ...DEFAULT_LOBBY_RANKING_PARAMS,
      quality_v2: CFG,
    });
    expect(parsed.success).toBe(true);

    const invalidWeights = LobbyRankingParamsSchema.safeParse({
      ...DEFAULT_LOBBY_RANKING_PARAMS,
      quality_v2: { ...CFG, attraction_weight: 0.4, depth_weight: 0.4, value_weight: 0.4 },
    });
    expect(invalidWeights.success).toBe(false);
  });

  it('computes accurate standard normal CDF and one-sided 90% Wilson upper bound', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.036433)).toBeCloseTo(0.85, 4);
    expect(normalCdf(1.281552)).toBeCloseTo(0.9, 4);
    expect(normalCdf(-1.644854)).toBeCloseTo(0.05, 4);

    // 200 exposures with 0 opens -> 90% upper bound < 1%
    expect(wilsonUpper90(0, 200)).toBeLessThan(0.01);
    // 200 exposures with 4 opens (2%) -> 90% upper bound > 1%
    expect(wilsonUpper90(4, 200)).toBeGreaterThan(0.01);
  });

  it('produces finite midpoint-anchored scores even on an empty/zero-evidence platform', () => {
    const scores = computeQualityV2Scores([
      rawCard({ characterId: 'cold-a' }),
      rawCard({ characterId: 'cold-b' }),
    ]);
    expect(scores).toHaveLength(2);
    for (const row of scores) {
      expect(row.score).toBeCloseTo(50, 1);
      expect(Number.isFinite(row.scoreSd)).toBe(true);
      expect(row.scoreSd).toBeGreaterThan(10);
      expect(row.isLowCandidate).toBe(false);
      expect(row.isUnattended).toBe(false);
      expect(row.logDepthRaw).toBeNull();
      expect(row.returnRateRaw).toBeNull();
    }
  });

  it('maps Beta posterior across frozen physical anchors and respects 10/65/25 retention-first stage weights', () => {
    const post = betaPosterior(10, 10, 0.5, 10);
    expect(post.mean).toBeCloseTo(0.75, 6);
    expect(anchorUnitScore(0.5, { low: 0.25, high: 0.75, prior_strength: 10 })).toBeCloseTo(0.5, 6);

    const strong = rawCard({
      characterId: 'ace',
      rawTalkUsers: 40,
      rawReturnUsers: 35,
      expN: 400,
      expK: 48, // 12% >> high 5.16%
      roomN: 45,
      roomK: 42, // 93% >> high 84.39%
      talkN: 40,
      survive5K: 36,
      deep20K: 22,
      logDepthK: 24,
      retN: 35,
      retK: 14,
      favK: 12,
      stardustK: 28,
      talkerCompositeSum: 40 * 75,
      talkerCompositeSqSum: 40 * (75 * 75 + 900),
    });
    const weak = rawCard({
      characterId: 'poor',
      rawTalkUsers: 25,
      rawReturnUsers: 22,
      expN: 300,
      expK: 3, // 1%
      roomN: 40,
      roomK: 20, // 50%
      talkN: 25,
      survive5K: 6,
      deep20K: 1,
      logDepthK: 5,
      retN: 22,
      retK: 1,
      favK: 0,
      stardustK: 2,
      talkerCompositeSum: 25 * 5,
      talkerCompositeSqSum: 25 * (5 * 5 + 400),
    });

    const res = computeQualityV2Scores([strong, weak], CFG);
    const aceScore = res.find((r) => r.characterId === 'ace')!;
    const poorScore = res.find((r) => r.characterId === 'poor')!;
    expect(aceScore.score).toBeGreaterThan(85);
    expect(aceScore.attractionScore).toBeGreaterThan(90);
    expect(aceScore.depthScore).toBeGreaterThan(85);
    expect(aceScore.valueScore).toBeGreaterThan(85);

    expect(poorScore.score).toBeLessThan(20);
    expect(poorScore.belowMedianProb).toBeGreaterThanOrEqual(0.85);
    expect(poorScore.isLowCandidate).toBe(true);

    // Changing stage weights to 100% value_weight shifts total score to valueScore
    const valueOnly: LobbyQualityV2Config = {
      ...CFG,
      attraction_weight: 0,
      depth_weight: 0,
      value_weight: 1,
    };
    const resValue = computeQualityV2Scores([strong, weak], valueOnly);
    expect(resValue[0]!.score).toBeCloseTo(resValue[0]!.valueScore, 2);

    // Cover-carried low-retention card loses decisively to modest-cover high-retention card
    const flashyHollow = rawCard({
      characterId: 'flashy-hollow',
      expN: 400,
      expK: 48,
      roomN: 50,
      roomK: 46,
      talkN: 30,
      survive5K: 12,
      deep20K: 2,
      logDepthK: 9,
      retN: 28,
      retK: 1,
      favK: 4,
      stardustK: 10,
    });
    const modestSticky = rawCard({
      characterId: 'modest-sticky',
      expN: 400,
      expK: 12,
      roomN: 50,
      roomK: 35,
      talkN: 30,
      survive5K: 26,
      deep20K: 15,
      logDepthK: 18,
      retN: 28,
      retK: 10,
      favK: 4,
      stardustK: 10,
    });
    const retentionCompare = computeQualityV2Scores([flashyHollow, modestSticky], CFG);
    const hollowRes = retentionCompare.find((r) => r.characterId === 'flashy-hollow')!;
    const stickyRes = retentionCompare.find((r) => r.characterId === 'modest-sticky')!;
    expect(hollowRes.attractionScore).toBeGreaterThan(85);
    expect(hollowRes.depthScore).toBeLessThan(25);
    expect(stickyRes.depthScore).toBeGreaterThan(75);
    expect(stickyRes.score - hollowRes.score).toBeGreaterThan(25);
  });

  it('protects niche high-depth cards (depthScore >= 60) from elimination and flags unattended cards separately', () => {
    const anchorBaseline = rawCard({
      characterId: 'baseline',
      expN: 1000,
      expK: 37,
      roomN: 100,
      roomK: 76,
      talkN: 100,
      survive5K: 61,
      deep20K: 23,
      logDepthK: 45,
      retN: 90,
      retK: 15,
      favK: 13.5,
      stardustK: 35.6,
      talkerCompositeSum: 100 * 40,
      talkerCompositeSqSum: 100 * (40 * 40 + 600),
    });
    // Niche card: terrible click/open & 0 fav/stardust, but loyal talkers chat deeply (depthScore >= 60)
    const niche = rawCard({
      characterId: 'niche-deep',
      expN: 500,
      expK: 4,
      roomN: 40,
      roomK: 15,
      talkN: 15,
      survive5K: 13,
      deep20K: 8,
      logDepthK: 9,
      retN: 15,
      retK: 6,
      favK: 0,
      stardustK: 0,
      talkerCompositeSum: 15 * 35,
      talkerCompositeSqSum: 15 * (35 * 35 + 100),
    });
    // Unattended card: 220 veteran exposures, 0 opens, 0 talkers
    const unattended = rawCard({
      characterId: 'unattended',
      expN: 220,
      expK: 0,
    });

    const results = computeQualityV2Scores([anchorBaseline, niche, unattended], CFG);
    const nicheRes = results.find((r) => r.characterId === 'niche-deep')!;
    expect(nicheRes.depthScore).toBeGreaterThanOrEqual(60);
    expect(nicheRes.isLowCandidate).toBe(false);

    const unattendedRes = results.find((r) => r.characterId === 'unattended')!;
    expect(unattendedRes.isUnattended).toBe(true);
    expect(unattendedRes.isLowCandidate).toBe(false);
  });
});
