import {
  LOBBY_ROTATION_HEAD_SIZE,
  QUALIFIED_V2_QUALITY_VERSION,
  type LobbyRotationConfig,
} from '@miniapp/shared';
import type { CardScore, RankingSnapshot } from './ranking-stats.js';

export { QUALIFIED_V2_QUALITY_VERSION };
export const QUALIFIED_QUALITY_VERSION = 'qualified-v1';
const DAY = 86_400_000;
const RELIABLE_SCORE = 40;
const TOP_SCORE = 70;
const TRUSTED_MAX_AGE = 90 * DAY;

export interface RecommendationCandidate {
  id: string;
  tags: readonly string[];
  /** A discoverable card must also have usable presentation content to use an exploration slot. */
  canExplore: boolean;
  /** Public listing timestamp (ms) used to prioritize genuinely fresh cards in exploration slots. */
  listedAtMs?: number;
}
export interface RecentRecommendationHead {
  id: string;
  characterIds: string[];
}
export interface BuildRecommendationInput {
  candidates: readonly RecommendationCandidate[];
  /** Existing protected quality order, used only when the new head cannot be formed. */
  fallbackOrder?: readonly string[];
  snapshot: RankingSnapshot | null;
  exposures: ReadonlyMap<string, number>;
  recent: readonly RecentRecommendationHead[];
  config: LobbyRotationConfig;
  now: number;
  seed: number;
}
export interface RecommendationOrder {
  characterIds: string[];
  headIds: string[];
  degraded: boolean;
}

/** 新用户保护期：注册后这么久内，首页头部固定为分数最高的一批，不做个性化轮换。 */
export const NEW_USER_FIXED_HEAD_DAYS = 7;

export function isNewUserFixedHeadWindow(createdAt: string | undefined, now: number): boolean {
  const created = createdAt ? Date.parse(createdAt) : Number.NaN;
  if (!Number.isFinite(created)) return false;
  return now - created < NEW_USER_FIXED_HEAD_DAYS * DAY;
}

/**
 * 新用户固定头部：直接取已有的受保护质量顺序（分数降序，样本太少时回落运营顺序），
 * 不做抽样、曝光惩罚和与上一批的去重，所以同一时期所有新用户看到同一批，换批也不变。
 */
export function buildNewUserOrder(
  candidates: readonly RecommendationCandidate[],
  fixedOrder: readonly string[]
): RecommendationOrder {
  const visible = new Set(candidates.map((c) => c.id));
  const characterIds = [...new Set([...fixedOrder, ...candidates.map((c) => c.id)])].filter((id) =>
    visible.has(id)
  );
  return {
    characterIds,
    headIds: characterIds.slice(0, LOBBY_ROTATION_HEAD_SIZE),
    degraded: false,
  };
}

/** Bounded recovery is independent of quality; unseen cards have no exposure penalty. */
export function exposureWeight(lastSeenAt: number | undefined, now: number, trusted: boolean) {
  if (lastSeenAt === undefined) return 1;
  const days = Math.max(0, now - lastSeenAt) / DAY;
  if (days <= 2) return 0.15;
  if (days < 7) return 0.15 + ((days - 2) / 5) * 0.85;
  if (days < 14 || !trusted) return 1;
  return 1 + Math.min(0.2, ((days - 14) / 7) * 0.2);
}

/** Stable bucket assignment also makes fixed-seed tests reproducible. */
export function recommendationHash(value: string): number {
  let hash = 2166136261;
  for (const char of value) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function rngFrom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function roundToCents(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Bounded UCB anti-shrinkage lift for newly graduated qualified-v2 cards (minSample <= n_eff < minSample+20).
 * Prior shrinkage (m=10) pulls small-sample good cards ~6-10 points toward 50 compared with 40-user hits
 * of identical true quality. Only cards already beating the platform mean (>52) receive lift (<=8 pts),
 * tapering smoothly to 0 once n_eff >= minSample + 20, so mediocre/bad cards are never inflated.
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
  const maturitySpan = 20;
  const smallSampleFactor = Math.max(0, 1 - (stat.sampleSize - minSample) / maturitySpan);
  if (smallSampleFactor <= 0) return stat.score;
  const aboveAverageConfidence = Math.min(1, (stat.score - 52) / 15);
  const lift = Math.min(
    8,
    0.25 * Math.min(stat.scoreSd, 32) * smallSampleFactor * aboveAverageConfidence
  );
  return Math.min(100, roundToCents(stat.score + lift));
}

/**
 * Resolves effective quality score for personalized rotation:
 * - qualified-v2 (active): pure current decayed evidence (sampleSize = n_eff >= minSample) with bounded
 *   UCB anti-shrinkage lift for newly graduated rising stars. Legacy trusted_* fields are never used.
 * - qualified-v1 (transient rollout compatibility): legacy trustedScore fallback during cutover.
 */
export function effectiveCardQuality(
  stat: CardScore | undefined,
  minSample: number,
  now: number
): number | null {
  if (stat?.qualityVersion === QUALIFIED_V2_QUALITY_VERSION) {
    if (!Number.isFinite(stat.score) || stat.sampleSize < minSample) return null;
    return ucbMatureQualityScore(stat, minSample);
  }
  if (stat?.qualityVersion !== QUALIFIED_QUALITY_VERSION) return null;
  if (stat.trustedAt === undefined || now - stat.trustedAt > TRUSTED_MAX_AGE) return null;
  // Current mature evidence wins even if it is worse than the previous trusted observation.
  if (stat.sampleSize >= minSample) return stat.score;
  if (stat.trustedScore === undefined) return null;
  if (stat.sampleSize > 0 && minSample > 0 && Number.isFinite(stat.score)) {
    const weight = stat.sampleSize / minSample;
    const blended = roundToCents(weight * stat.score + (1 - weight) * stat.trustedScore);
    return Math.min(stat.trustedScore, blended);
  }
  return stat.trustedScore;
}

const quality = effectiveCardQuality;

function canEnterExplorationSlot(
  candidate: RecommendationCandidate,
  effectiveScore: number | null | undefined,
  stat: CardScore | undefined,
  minSample: number,
  now: number
): boolean {
  if (!candidate.canExplore || effectiveScore !== null) return false;
  if (!stat) return true;
  if (stat.qualityVersion === QUALIFIED_V2_QUALITY_VERSION) {
    if (stat.sampleSize >= minSample || stat.isUnattended) return false;
    // Halfway to graduation with clearly poor early veteran retention: stop wasting head explore slots.
    if (stat.sampleSize >= 4 && stat.score < 32) return false;
    return true;
  }
  return (
    (!stat.qualityVersion || stat.qualityVersion === QUALIFIED_QUALITY_VERSION) &&
    (stat.sampleSize < minSample ||
      (stat.trustedAt !== undefined &&
        now - stat.trustedAt > TRUSTED_MAX_AGE &&
        (stat.trustedScore ?? -1) >= RELIABLE_SCORE))
  );
}

/**
 * Concentrates scarce head exploration slots on genuinely fresh releases (<=14d) and promising early
 * UCB sprouts (1 <= n_eff < 8 with strong early veteran feedback), preventing hundreds of >30d
 * stagnant cold cards from diluting newcomer discovery.
 */
export function explorationPriorityWeight(
  candidate: RecommendationCandidate,
  stat: CardScore | undefined,
  now: number
): number {
  let freshness = 1;
  if (candidate.listedAtMs !== undefined && Number.isFinite(candidate.listedAtMs)) {
    const ageDays = Math.max(0, now - candidate.listedAtMs) / DAY;
    if (ageDays <= 7) {
      freshness = 2.6;
    } else if (ageDays <= 14) {
      freshness = 1.8;
    } else if (ageDays > 30) {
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

/** Full-tail order is captured once; only the first twelve are sampled. */
export function buildRecommendationOrder(input: BuildRecommendationInput): RecommendationOrder {
  const { snapshot, config, recent, now } = input;
  const candidates = [...new Map(input.candidates.map((c) => [c.id, c])).values()];
  const fallback = (): RecommendationOrder => {
    const visible = new Set(candidates.map((c) => c.id));
    const characterIds = [
      ...new Set([...(input.fallbackOrder ?? []), ...candidates.map((c) => c.id)]),
    ].filter((id) => visible.has(id));
    return {
      characterIds,
      headIds: characterIds.slice(0, LOBBY_ROTATION_HEAD_SIZE),
      degraded: true,
    };
  };
  if (!snapshot) return fallback();

  const scores = new Map(
    candidates.map((c) => [c.id, quality(snapshot.scores.get(c.id), snapshot.minSample, now)])
  );
  const reliable = candidates.filter((c) => (scores.get(c.id) ?? -1) >= RELIABLE_SCORE);
  const top = reliable.filter((c) => (scores.get(c.id) ?? 0) >= TOP_SCORE);
  // New/under-sampled cards may explore. A mature poor score is not an exploration opportunity.
  const explore = candidates.filter((c) =>
    canEnterExplorationSlot(c, scores.get(c.id), snapshot.scores.get(c.id), snapshot.minSample, now)
  );
  if (
    reliable.length < Math.min(4, candidates.length) ||
    reliable.length === 0 ||
    reliable.length + Math.min(config.exploration_count, explore.length) <
      Math.min(LOBBY_ROTATION_HEAD_SIZE, candidates.length)
  )
    return fallback();

  const rng = rngFrom(input.seed);
  const selected: RecommendationCandidate[] = [];
  const taken = new Set<string>();
  const last = new Set(recent[0]?.characterIds ?? []);
  const older = new Set(recent.slice(1, 3).flatMap((batch) => batch.characterIds));
  let repeated = 0;
  let relaxed = false;
  const weight = (candidate: RecommendationCandidate) => {
    const score = scores.get(candidate.id);
    const trusted = score !== null && score !== undefined;
    const baseQuality = trusted
      ? 0.5 + score / 100
      : explorationPriorityWeight(candidate, snapshot.scores.get(candidate.id), now);
    const tagMatches = selected.filter((other) =>
      candidate.tags.some((tag) => other.tags.includes(tag))
    ).length;
    return (
      (baseQuality *
        exposureWeight(input.exposures.get(candidate.id), now, trusted) *
        (older.has(candidate.id) ? 0.55 : 1)) /
      (1 + tagMatches * 0.45)
    );
  };
  const add = (candidate: RecommendationCandidate) => {
    taken.add(candidate.id);
    selected.push(candidate);
    if (last.has(candidate.id)) repeated += 1;
  };
  const draw = (pool: readonly RecommendationCandidate[]) => {
    if (pool.length === 0) return false;
    const weights = pool.map(weight);
    let pick = rng() * weights.reduce((sum, w) => sum + w, 0);
    for (let index = 0; index < pool.length; index += 1) {
      pick -= weights[index]!;
      if (pick <= 0 || index === pool.length - 1) {
        add(pool[index]!);
        return true;
      }
    }
    return false;
  };
  const choose = (preferred: readonly RecommendationCandidate[], backup = preferred) => {
    // Exhaust genuinely fresh reliable candidates before spending a repeat slot. This avoids
    // random early repeats making the 2-of-12 guarantee fail despite sufficient inventory.
    for (const pool of [preferred, backup]) {
      if (draw(pool.filter((c) => !taken.has(c.id) && !last.has(c.id)))) return true;
    }
    const remaining = backup.filter((c) => !taken.has(c.id));
    if (remaining.length === 0) return false;
    if (repeated >= config.max_repeat) relaxed = true;
    return draw(remaining);
  };
  while (selected.length < Math.min(4, reliable.length)) {
    if (!choose(top, reliable)) break;
  }
  const explorationCount = Math.min(config.exploration_count, explore.length);
  const reliableTarget = LOBBY_ROTATION_HEAD_SIZE - explorationCount;
  while (selected.length < reliableTarget) {
    if (!choose(reliable)) break;
  }
  for (
    let slot = 0;
    slot < explorationCount && selected.length < LOBBY_ROTATION_HEAD_SIZE;
    slot++
  ) {
    const freshExplore = explore.filter((c) => !taken.has(c.id) && !last.has(c.id));
    if (draw(freshExplore)) continue;
    // Do not spend a repeat on an exploration card if a fresh proven card can fill the slot.
    if (draw(reliable.filter((c) => !taken.has(c.id) && !last.has(c.id)))) continue;
    if (!choose(explore, [...explore, ...reliable])) break;
  }
  while (selected.length < LOBBY_ROTATION_HEAD_SIZE) {
    if (!choose(reliable)) break;
  }

  // The existing catalog order supplies the tail (including lower-quality/cold cards). Insufficient
  // quality inventory is reported, rather than labelling those tail cards as quality selections.
  const characterIds = [...selected, ...candidates.filter((c) => !taken.has(c.id))].map(
    (c) => c.id
  );
  return {
    characterIds,
    headIds: characterIds.slice(0, LOBBY_ROTATION_HEAD_SIZE),
    degraded:
      relaxed ||
      repeated > config.max_repeat ||
      selected.length < Math.min(LOBBY_ROTATION_HEAD_SIZE, candidates.length),
  };
}
