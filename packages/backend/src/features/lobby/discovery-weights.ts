import { QUALIFIED_V2_QUALITY_VERSION } from '@miniapp/shared';
import type { CardScore } from './ranking-stats.js';

const DAY = 86_400_000;
const RISING_FRESH_WINDOW_MS = 14 * DAY;
const STAGNANT_COLD_AGE_DAYS = 30;
/** Discovery discount for cards the user has already chatted with (sessions live in the Chat tab). */
export const EXPERIENCED_CARD_WEIGHT = 0.22;
/** Paced discovery cadence after head: 3 reliable mature cards + 1 rising card per 4-card screen. */
export const LOBBY_MATURE_TO_RISING_PACE = 3;

function roundToCents(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Exposure down-weighting for veteran rotation (both head and personalized upper tail):
 * - Unseen cards always hold the highest freshness baseline (1.0).
 * - Recently exposed cards cool down sharply (0.08 for 48h), recover gradually to 0.55 by day 10
 *   and 0.85 by day 28, never exceeding unseen cards (<= 0.85).
 * - Multi-batch repeat exposures (seenCount = 2..3) apply compound fatigue (0.72x, 0.52x).
 */
export function exposureWeight(
  lastSeenAt: number | undefined,
  now: number,
  _trusted?: boolean,
  seenCount = 1
): number {
  if (lastSeenAt === undefined) return 1;
  const days = Math.max(0, now - lastSeenAt) / DAY;
  let recency: number;
  if (days <= 2) recency = 0.08;
  else if (days < 10) recency = 0.08 + ((days - 2) / 8) * 0.47;
  else if (days < 28) recency = 0.55 + ((days - 10) / 18) * 0.3;
  else recency = 0.85;
  const repeatFatigue = seenCount > 1 ? Math.pow(0.72, Math.min(2, Math.floor(seenCount) - 1)) : 1;
  return recency * repeatFatigue;
}

/**
 * Balanced nonlinear quality weight: separates 85-pt hits (~5x) from 42-pt borderline cards so
 * mediocre 40-50s do not dilute Screens 2-3, while keeping a moderate ~1.8x spread across 70-90
 * so all 30+ top-tier cards rotate dynamically across Screen 1 instead of locking onto 4 cards.
 */
export function matureQualityWeight(score: number): number {
  const clamped = Math.max(0, Math.min(100, score));
  return 0.35 + 2.65 * Math.pow(Math.max(0, clamped - 35) / 65, 1.6);
}

export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Efraimidis-Spirakis (2006) weighted random permutation without replacement:
 * sorting descending by ln(u) / w produces the exact sequential weighted roulette distribution.
 */
export function weightedPermutation<T>(
  items: readonly T[],
  weightOf: (item: T) => number,
  rng: () => number
): T[] {
  if (items.length <= 1) return [...items];
  return items
    .map((item) => {
      const u = Math.max(1e-9, Math.min(1 - 1e-9, rng()));
      const w = Math.max(1e-6, weightOf(item));
      return { item, key: Math.log(u) / w };
    })
    .sort((a, b) => b.key - a.key)
    .map((entry) => entry.item);
}

export function interleavePaced<T>(
  primary: readonly T[],
  secondary: readonly T[],
  primaryPerSecondary = LOBBY_MATURE_TO_RISING_PACE
): T[] {
  const out: T[] = [];
  let pIdx = 0;
  let sIdx = 0;
  while (pIdx < primary.length) {
    const chunkEnd = Math.min(primary.length, pIdx + primaryPerSecondary);
    while (pIdx < chunkEnd) {
      out.push(primary[pIdx]!);
      pIdx += 1;
    }
    if (sIdx < secondary.length) {
      out.push(secondary[sIdx]!);
      sIdx += 1;
    }
  }
  while (sIdx < secondary.length) {
    out.push(secondary[sIdx]!);
    sIdx += 1;
  }
  return out;
}

/**
 * Bounded UCB anti-shrinkage lift for newly graduated qualified-v2 cards (minSample <= n_eff < minSample+20).
 * Only cards already beating the platform mean (>52) receive lift (<=8 pts), tapering smoothly to 0
 * once n_eff >= minSample + 20, so mediocre/bad cards are never inflated.
 */
export function ucbMatureQualityScore(stat: CardScore, minSample: number): number {
  if (
    stat.qualityVersion !== QUALIFIED_V2_QUALITY_VERSION ||
    stat.sampleSize < minSample ||
    stat.score <= 52 ||
    stat.scoreSd === undefined ||
    stat.scoreSd <= 0
  ) {
    return stat.score;
  }
  const smallSampleFactor = Math.max(0, 1 - (stat.sampleSize - minSample) / 20);
  if (smallSampleFactor <= 0) return stat.score;
  const aboveAverageConfidence = Math.min(1, (stat.score - 52) / 15);
  const lift = Math.min(
    8,
    0.55 * Math.min(stat.scoreSd, 16) * smallSampleFactor * aboveAverageConfidence
  );
  return Math.min(100, roundToCents(stat.score + lift));
}

export function isEarlyColdFlop(stat: CardScore | undefined): boolean {
  if (stat?.qualityVersion !== QUALIFIED_V2_QUALITY_VERSION) return false;
  if (stat.sampleSize >= 3 && stat.depthScore !== undefined && stat.depthScore < 18) return true;
  return stat.sampleSize >= 4 && stat.score < 32;
}

export function isRisingDiscoveryCard(
  item: { id: string; listedAtMs?: number },
  stat: CardScore | undefined,
  now: number | undefined
): boolean {
  if (now === undefined || stat?.isUnattended || isEarlyColdFlop(stat)) return false;
  const isFreshRelease =
    item.listedAtMs !== undefined &&
    Number.isFinite(item.listedAtMs) &&
    now - item.listedAtMs <= RISING_FRESH_WINDOW_MS &&
    (stat?.exposureNEff ?? 0) < 100;
  const isHighPotentialSprout =
    stat?.qualityVersion === QUALIFIED_V2_QUALITY_VERSION &&
    stat.sampleSize >= 1 &&
    stat.score >= 55;
  return isFreshRelease || isHighPotentialSprout;
}

export function isStagnantColdCard(
  item: { id: string; listedAtMs?: number },
  stat: CardScore | undefined,
  now: number
): boolean {
  if (isEarlyColdFlop(stat)) return true;
  if (item.listedAtMs === undefined || !Number.isFinite(item.listedAtMs)) return false;
  const ageDays = Math.max(0, now - item.listedAtMs) / DAY;
  if (ageDays <= STAGNANT_COLD_AGE_DAYS) return false;
  return (stat?.sampleSize ?? 0) < 2 || (stat?.exposureNEff ?? 0) >= 60;
}

/**
 * Concentrates scarce exploration slots on genuinely fresh releases (<=14d) and promising early
 * UCB sprouts (1 <= n_eff < 8 with strong early veteran feedback), while tapering >30d stagnant cold cards.
 */
export function explorationPriorityWeight(
  candidate: { id: string; listedAtMs?: number },
  stat: CardScore | undefined,
  now: number
): number {
  let freshness = 1;
  if (candidate.listedAtMs !== undefined && Number.isFinite(candidate.listedAtMs)) {
    const ageDays = Math.max(0, now - candidate.listedAtMs) / DAY;
    if (ageDays <= 7) freshness = 2.6;
    else if (ageDays <= 14) freshness = 1.8;
    else if (ageDays > STAGNANT_COLD_AGE_DAYS) {
      const sample = stat?.sampleSize ?? 0;
      const exp = stat?.exposureNEff ?? 0;
      freshness = sample < 2 || exp >= 60 ? 0.12 : 0.6;
    }
  }
  let exposureTaper = 1;
  if (stat?.exposureNEff !== undefined && Number.isFinite(stat.exposureNEff)) {
    if (stat.exposureNEff < 40) exposureTaper = 1.25;
    else if (stat.exposureNEff > 100) exposureTaper = 0.3;
  }
  let potential = 1;
  if (
    stat?.qualityVersion === QUALIFIED_V2_QUALITY_VERSION &&
    stat.sampleSize >= 1 &&
    Number.isFinite(stat.score)
  ) {
    potential = Math.max(0.35, Math.min(2.2, 1 + (stat.score - 50) / 25));
  }
  return freshness * exposureTaper * potential;
}
