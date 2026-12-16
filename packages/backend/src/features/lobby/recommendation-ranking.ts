import {
  LOBBY_ROTATION_HEAD_SIZE,
  QUALIFIED_V2_QUALITY_VERSION,
  type LobbyRotationConfig,
} from '@miniapp/shared';
import type { CardScore, RankingSnapshot } from './ranking-stats.js';
import {
  createSeededRng,
  EXPERIENCED_CARD_WEIGHT,
  explorationPriorityWeight,
  exposureWeight,
  hasAcceptableMatureRetention,
  hasEarlyWeakRetention,
  interleavePaced,
  isEarlyColdFlop,
  isRisingDiscoveryCard,
  isStagnantColdCard,
  LOBBY_MATURE_TO_RISING_PACE,
  matureQualityWeight,
  matureRetentionMultiplier,
  MIN_RELIABLE_DEPTH_SCORE,
  ucbMatureQualityScore,
  weightedPermutation,
} from './discovery-weights.js';

export {
  createSeededRng,
  EXPERIENCED_CARD_WEIGHT,
  explorationPriorityWeight,
  exposureWeight,
  hasAcceptableMatureRetention,
  hasEarlyWeakRetention,
  interleavePaced,
  isEarlyColdFlop,
  isRisingDiscoveryCard,
  isStagnantColdCard,
  LOBBY_MATURE_TO_RISING_PACE,
  matureQualityWeight,
  matureRetentionMultiplier,
  MIN_RELIABLE_DEPTH_SCORE,
  QUALIFIED_V2_QUALITY_VERSION,
  ucbMatureQualityScore,
  weightedPermutation,
};
export const QUALIFIED_QUALITY_VERSION = 'qualified-v1';
const DAY = 86_400_000;
export const RELIABLE_SCORE = 40;
const TOP_SCORE = 70;
const TRUSTED_MAX_AGE = 90 * DAY;

export interface RecommendationCandidate {
  id: string;
  tags: readonly string[];
  /** A discoverable card must also have usable presentation content to use an exploration slot. */
  canExplore: boolean;
  /** Public listing timestamp (ms) used to prioritize genuinely fresh cards in exploration slots. */
  listedAtMs?: number;
  /** UGC author user_id (undefined for official catalog cards) used to prevent single-creator flooding. */
  creatorId?: string;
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
  /** Number of recent batches (1..3) in which the user was exposed to each card. */
  exposureCounts?: ReadonlyMap<string, number>;
  /** Character IDs the user has already chatted with, down-weighted so discovery favors unplayed cards. */
  experienced?: ReadonlySet<string>;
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

/** Stable bucket assignment also makes fixed-seed tests reproducible. */
export function recommendationHash(value: string): number {
  let hash = 2166136261;
  for (const char of value) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function roundToCents(value: number): number {
  return Math.round(value * 100) / 100;
}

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
  if (stat.sampleSize >= minSample) return stat.score;
  if (stat.trustedScore === undefined) return null;
  if (stat.sampleSize > 0 && minSample > 0 && Number.isFinite(stat.score)) {
    const weight = stat.sampleSize / minSample;
    const blended = roundToCents(weight * stat.score + (1 - weight) * stat.trustedScore);
    return Math.min(stat.trustedScore, blended);
  }
  return stat.trustedScore;
}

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
    if (stat.sampleSize >= minSample || stat.isUnattended || isEarlyColdFlop(stat)) return false;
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

function muxHeadScreens(
  screen1: readonly RecommendationCandidate[],
  reliableMid: readonly RecommendationCandidate[],
  exploreSlots: readonly RecommendationCandidate[]
): RecommendationCandidate[] {
  if (exploreSlots.length >= 2 && screen1.length === 4 && reliableMid.length >= 6) {
    return [
      ...screen1,
      ...reliableMid.slice(0, 3),
      exploreSlots[0]!,
      ...reliableMid.slice(3, 6),
      exploreSlots[1]!,
      ...reliableMid.slice(6),
    ];
  }
  if (exploreSlots.length === 1 && screen1.length === 4 && reliableMid.length >= 3) {
    return [...screen1, ...reliableMid.slice(0, 3), exploreSlots[0]!, ...reliableMid.slice(3)];
  }
  return [...screen1, ...reliableMid, ...exploreSlots];
}

function buildPersonalizedTail(
  remaining: readonly RecommendationCandidate[],
  scores: ReadonlyMap<string, number | null>,
  snapshot: RankingSnapshot,
  personalDiscount: (id: string, trusted: boolean) => number,
  now: number,
  rng: () => number
): RecommendationCandidate[] {
  const remainingReliable: RecommendationCandidate[] = [];
  const remainingRising: RecommendationCandidate[] = [];
  const remainingOther: RecommendationCandidate[] = [];
  for (const candidate of remaining) {
    const score = scores.get(candidate.id);
    const stat = snapshot.scores.get(candidate.id);
    if (
      score !== null &&
      score !== undefined &&
      score >= RELIABLE_SCORE &&
      hasAcceptableMatureRetention(stat)
    ) {
      remainingReliable.push(candidate);
    } else if (
      isRisingDiscoveryCard(candidate, stat, now) &&
      canEnterExplorationSlot(candidate, score, stat, snapshot.minSample, now)
    ) {
      remainingRising.push(candidate);
    } else {
      remainingOther.push(candidate);
    }
  }
  const permutedReliable = weightedPermutation(
    remainingReliable,
    (c) =>
      matureQualityWeight(scores.get(c.id)!) *
      matureRetentionMultiplier(snapshot.scores.get(c.id)) *
      personalDiscount(c.id, true),
    rng
  );
  const permutedRising = weightedPermutation(
    remainingRising,
    (c) =>
      explorationPriorityWeight(c, snapshot.scores.get(c.id), now) * personalDiscount(c.id, false),
    rng
  );
  return [...interleavePaced(permutedReliable, permutedRising), ...remainingOther];
}

interface HeadSamplerParams {
  top: readonly RecommendationCandidate[];
  reliable: readonly RecommendationCandidate[];
  explore: readonly RecommendationCandidate[];
  scores: ReadonlyMap<string, number | null>;
  snapshot: RankingSnapshot;
  config: LobbyRotationConfig;
  last: ReadonlySet<string>;
  personalDiscount: (id: string, trusted: boolean) => number;
  now: number;
  rng: () => number;
}

function sampleScreenHead(params: HeadSamplerParams) {
  const { top, reliable, explore, scores, snapshot, config, last, personalDiscount, now, rng } =
    params;
  const selected: RecommendationCandidate[] = [];
  const taken = new Set<string>();
  let repeated = 0;
  let relaxed = false;

  const weight = (c: RecommendationCandidate) => {
    const score = scores.get(c.id);
    const stat = snapshot.scores.get(c.id);
    const trusted = score !== null && score !== undefined;
    const base = trusted
      ? matureQualityWeight(score) * matureRetentionMultiplier(stat)
      : explorationPriorityWeight(c, stat, now);
    const tagMatches = selected.filter((o) => c.tags.some((t) => o.tags.includes(t))).length;
    const creatorMatches =
      c.creatorId !== undefined ? selected.filter((o) => o.creatorId === c.creatorId).length : 0;
    return (
      (base * personalDiscount(c.id, trusted)) /
      ((1 + tagMatches * 0.45) * (1 + creatorMatches * 0.5))
    );
  };
  const draw = (pool: readonly RecommendationCandidate[]) => {
    if (pool.length === 0) return false;
    const weights = pool.map(weight);
    let pick = rng() * weights.reduce((sum, w) => sum + w, 0);
    for (let i = 0; i < pool.length; i += 1) {
      pick -= weights[i]!;
      if (pick <= 0 || i === pool.length - 1) {
        taken.add(pool[i]!.id);
        selected.push(pool[i]!);
        if (last.has(pool[i]!.id)) repeated += 1;
        return true;
      }
    }
    return false;
  };
  const choose = (preferred: readonly RecommendationCandidate[], backup = preferred) => {
    for (const pool of [preferred, backup]) {
      if (draw(pool.filter((c) => !taken.has(c.id) && !last.has(c.id)))) return true;
    }
    const remaining = backup.filter((c) => !taken.has(c.id));
    if (remaining.length === 0) return false;
    if (repeated >= config.max_repeat) relaxed = true;
    return draw(remaining);
  };

  const screen1: RecommendationCandidate[] = [];
  while (screen1.length < Math.min(4, reliable.length)) {
    const before = selected.length;
    if (!choose(top, reliable)) break;
    if (selected.length > before) screen1.push(selected[selected.length - 1]!);
  }
  const explorationCount = Math.min(config.exploration_count, explore.length);
  const reliableTarget = LOBBY_ROTATION_HEAD_SIZE - explorationCount;
  const reliableMidRaw: RecommendationCandidate[] = [];
  while (selected.length < reliableTarget) {
    const before = selected.length;
    if (!choose(reliable)) break;
    if (selected.length > before) reliableMidRaw.push(selected[selected.length - 1]!);
  }
  const exploreSlots: RecommendationCandidate[] = [];
  for (let s = 0; s < explorationCount && selected.length < LOBBY_ROTATION_HEAD_SIZE; s++) {
    const before = selected.length;
    if (!draw(explore.filter((c) => !taken.has(c.id) && !last.has(c.id)))) {
      if (!draw(reliable.filter((c) => !taken.has(c.id) && !last.has(c.id)))) {
        if (!choose(explore, [...explore, ...reliable])) break;
      }
    }
    if (selected.length > before) exploreSlots.push(selected[selected.length - 1]!);
  }
  while (selected.length < LOBBY_ROTATION_HEAD_SIZE) {
    const before = selected.length;
    if (!choose(reliable)) break;
    if (selected.length > before) reliableMidRaw.push(selected[selected.length - 1]!);
  }

  const reliableMid = reliableMidRaw
    .map((c) => ({
      c,
      p:
        matureQualityWeight(scores.get(c.id) ?? RELIABLE_SCORE) *
        matureRetentionMultiplier(snapshot.scores.get(c.id)) *
        personalDiscount(c.id, true) *
        (0.88 + 0.24 * rng()),
    }))
    .sort((a, b) => b.p - a.p)
    .map((entry) => entry.c);

  return {
    head: muxHeadScreens(screen1, reliableMid, exploreSlots),
    taken,
    selectedCount: selected.length,
    repeated,
    relaxed,
  };
}

/** Personalized 12-card screen-muxed head + exposure-aware 3:1 interleaved discovery tail. */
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
    candidates.map((c) => [
      c.id,
      effectiveCardQuality(snapshot.scores.get(c.id), snapshot.minSample, now),
    ])
  );
  const reliable = candidates.filter(
    (c) =>
      (scores.get(c.id) ?? -1) >= RELIABLE_SCORE &&
      hasAcceptableMatureRetention(snapshot.scores.get(c.id))
  );
  const top = reliable.filter((c) => (scores.get(c.id) ?? 0) >= TOP_SCORE);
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

  const rng = createSeededRng(input.seed);
  const last = new Set(recent[0]?.characterIds ?? []);
  const older = new Set(recent.slice(1, 3).flatMap((batch) => batch.characterIds));
  const personalDiscount = (id: string, trusted: boolean) =>
    exposureWeight(input.exposures.get(id), now, trusted, input.exposureCounts?.get(id) ?? 1) *
    (input.experienced?.has(id) ? EXPERIENCED_CARD_WEIGHT : 1) *
    (older.has(id) ? 0.5 : 1);

  const sampled = sampleScreenHead({
    top,
    reliable,
    explore,
    scores,
    snapshot,
    config,
    last,
    personalDiscount,
    now,
    rng,
  });
  const tail = buildPersonalizedTail(
    candidates.filter((c) => !sampled.taken.has(c.id)),
    scores,
    snapshot,
    personalDiscount,
    now,
    rng
  );
  const characterIds = [...sampled.head, ...tail].map((c) => c.id);
  return {
    characterIds,
    headIds: characterIds.slice(0, LOBBY_ROTATION_HEAD_SIZE),
    degraded:
      sampled.relaxed ||
      sampled.repeated > config.max_repeat ||
      sampled.selectedCount < Math.min(LOBBY_ROTATION_HEAD_SIZE, candidates.length),
  };
}
