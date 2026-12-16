import {
  DEFAULT_LOBBY_QUALITY_V2_CONFIG,
  type LobbyQualityV2Anchors,
  type LobbyQualityV2Config,
  type MetricAnchor,
} from '@miniapp/shared';

/** One-sided 90% standard normal quantile: Phi(1.2815515655) = 0.90 */
const Z_ONE_SIDED_90 = 1.2815515655446004;
/** Prior pseudo-users for blending per-card talker composite variance with pooled platform variance */
const TALKER_VARIANCE_PRIOR_USERS = 10;
/** Conservative fallback talker composite variance (on bounded 0-90 talker points scale) when cold */
const DEFAULT_POOLED_TALKER_VAR = 1100;

export interface RawCardQualityV2Stats {
  characterId: string;
  /** Raw count of qualified veteran talkers in window (stored in legacy n_c column). */
  rawTalkUsers: number;
  /** Raw count of veteran talkers with completed return observation (stored in legacy k_c column). */
  rawReturnUsers: number;
  /** Monotonic all-time veteran evidence count (exposed + room + valid turns). */
  cumulativeVetEvidence: number;
  expN: number;
  expK: number;
  roomN: number;
  roomK: number;
  /** Time-decayed & version-weighted effective veteran talkers (n_eff). */
  talkN: number;
  survive5K: number;
  deep20K: number;
  logDepthK: number;
  retN: number;
  retK: number;
  favK: number;
  stardustK: number;
  /** Weighted sum of per-user linearized talker composite x_{u,c} (stages 2 + 3). */
  talkerCompositeSum: number;
  /** Weighted sum of squares of per-user linearized talker composite x_{u,c}^2. */
  talkerCompositeSqSum: number;
}

export interface CardQualityV2Score {
  characterId: string;
  rawTalkUsers: number;
  rawReturnUsers: number;
  cumulativeVetEvidence: number;
  nEff: number;
  exposureNEff: number;
  logDepthRaw: number | null;
  logDepthPosterior: number;
  returnRateRaw: number | null;
  attractionScore: number;
  depthScore: number;
  valueScore: number;
  score: number;
  scoreSd: number;
  belowMedianProb: number;
  isLowCandidate: boolean;
  isUnattended: boolean;
  anchorVersion: string;
}

type PlatformPriors = Record<keyof LobbyQualityV2Anchors, number>;

interface BetaPosterior {
  mean: number;
  variance: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26, max absolute error < 1.5e-7). */
export function normalCdf(z: number): number {
  if (!Number.isFinite(z)) return 0.5;
  if (z <= -8) return 0;
  if (z >= 8) return 1;

  const absX = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  const erfApprox = 1 - poly * Math.exp(-absX * absX);
  return 0.5 * (1 + (z < 0 ? -erfApprox : erfApprox));
}

/** One-sided 90% Wilson upper confidence bound for binomial proportion k / n. */
export function wilsonUpper90(k: number, n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 1;
  const p = clamp01(k / n);
  const z2 = Z_ONE_SIDED_90 * Z_ONE_SIDED_90;
  const center = p + z2 / (2 * n);
  const halfWidth = Z_ONE_SIDED_90 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return clamp01((center + halfWidth) / (1 + z2 / n));
}

export function betaPosterior(
  k: number,
  n: number,
  priorMean: number,
  priorStrength: number
): BetaPosterior {
  const safeN = Number.isFinite(n) && n > 0 ? n : 0;
  const safeK = Number.isFinite(k) ? Math.max(0, Math.min(safeN, k)) : 0;
  const p0 = clamp01(priorMean);
  const m = Math.max(0.1, priorStrength);
  const alpha = m * p0 + safeK;
  const beta = m * (1 - p0) + (safeN - safeK);
  const total = alpha + beta;
  return {
    mean: alpha / total,
    variance: (alpha * beta) / (total * total * (total + 1)),
  };
}

export function anchorUnitScore(posteriorMean: number, anchor: MetricAnchor): number {
  const span = anchor.high - anchor.low;
  if (!Number.isFinite(span) || span <= 0) return 0.5;
  return clamp01((posteriorMean - anchor.low) / span);
}

function priorOrMidpoint(sumK: number, sumN: number, anchor: MetricAnchor): number {
  if (Number.isFinite(sumN) && sumN > 0 && Number.isFinite(sumK)) {
    return clamp01(sumK / sumN);
  }
  return 0.5 * (anchor.low + anchor.high);
}

function resolvePlatformPriors(
  rows: readonly RawCardQualityV2Stats[],
  anchors: LobbyQualityV2Anchors
): PlatformPriors {
  let expN = 0,
    expK = 0,
    roomN = 0,
    roomK = 0,
    talkN = 0,
    s5K = 0,
    d20K = 0,
    logdK = 0,
    retN = 0,
    retK = 0,
    favK = 0,
    payK = 0;

  for (const r of rows) {
    expN += r.expN;
    expK += r.expK;
    roomN += r.roomN;
    roomK += r.roomK;
    talkN += r.talkN;
    s5K += r.survive5K;
    d20K += r.deep20K;
    logdK += r.logDepthK;
    retN += r.retN;
    retK += r.retK;
    favK += r.favK;
    payK += r.stardustK;
  }

  return {
    exposure_open: priorOrMidpoint(expK, expN, anchors.exposure_open),
    room_open: priorOrMidpoint(roomK, roomN, anchors.room_open),
    survive_5: priorOrMidpoint(s5K, talkN, anchors.survive_5),
    deep_20: priorOrMidpoint(d20K, talkN, anchors.deep_20),
    log_depth: priorOrMidpoint(logdK, talkN, anchors.log_depth),
    return_7d: priorOrMidpoint(retK, retN, anchors.return_7d),
    favorite: priorOrMidpoint(favK, talkN, anchors.favorite),
    stardust: priorOrMidpoint(payK, talkN, anchors.stardust),
  };
}

function cardTalkerVariance(row: RawCardQualityV2Stats): number {
  if (row.talkN <= 0) return 0;
  const mean = row.talkerCompositeSum / row.talkN;
  return Math.max(0, row.talkerCompositeSqSum / row.talkN - mean * mean);
}

function resolvePooledTalkerVariance(rows: readonly RawCardQualityV2Stats[]): number {
  for (const minWeight of [5, 2]) {
    let weightedVarSum = 0;
    let weightSum = 0;
    for (const row of rows) {
      if (row.talkN >= minWeight) {
        weightedVarSum += row.talkN * cardTalkerVariance(row);
        weightSum += row.talkN;
      }
    }
    if (weightSum > 0 && weightedVarSum / weightSum >= 1) {
      return weightedVarSum / weightSum;
    }
  }
  return DEFAULT_POOLED_TALKER_VAR;
}

interface ScoringContext {
  config: LobbyQualityV2Config;
  priors: PlatformPriors;
  pooledTalkVar: number;
  expSlope: number;
  roomSlope: number;
  stage1TermMaxVar: number;
}

function scoreSingleCard(row: RawCardQualityV2Stats, ctx: ScoringContext): CardQualityV2Score {
  const { config, priors, pooledTalkVar, expSlope, roomSlope } = ctx;
  const { anchors } = config;
  const post = (k: number, n: number, key: keyof LobbyQualityV2Anchors) =>
    betaPosterior(k, n, priors[key], anchors[key].prior_strength);

  const expPost = post(row.expK, row.expN, 'exposure_open');
  const roomPost = post(row.roomK, row.roomN, 'room_open');
  const s5Post = post(row.survive5K, row.talkN, 'survive_5');
  const d20Post = post(row.deep20K, row.talkN, 'deep_20');
  const logdPost = post(row.logDepthK, row.talkN, 'log_depth');
  const retPost = post(row.retK, row.retN, 'return_7d');
  const favPost = post(row.favK, row.talkN, 'favorite');
  const payPost = post(row.stardustK, row.talkN, 'stardust');

  const attractionUnit =
    0.5 * anchorUnitScore(expPost.mean, anchors.exposure_open) +
    0.5 * anchorUnitScore(roomPost.mean, anchors.room_open);
  const depthUnit =
    0.25 * anchorUnitScore(s5Post.mean, anchors.survive_5) +
    0.25 * anchorUnitScore(d20Post.mean, anchors.deep_20) +
    0.2 * anchorUnitScore(logdPost.mean, anchors.log_depth) +
    0.3 * anchorUnitScore(retPost.mean, anchors.return_7d);
  const valueUnit =
    0.5 * anchorUnitScore(favPost.mean, anchors.favorite) +
    0.5 * anchorUnitScore(payPost.mean, anchors.stardust);

  const rawScore =
    100 *
    (config.attraction_weight * attractionUnit +
      config.depth_weight * depthUnit +
      config.value_weight * valueUnit);
  const score = roundTo(Math.max(0, Math.min(100, rawScore)), 2);
  const attractionScore = roundTo(100 * attractionUnit, 2);
  const depthScore = roundTo(100 * depthUnit, 2);
  const valueScore = roundTo(100 * valueUnit, 2);

  const talkDenom = row.talkN + TALKER_VARIANCE_PRIOR_USERS;
  const talkVar =
    (row.talkN * cardTalkerVariance(row) + TALKER_VARIANCE_PRIOR_USERS * pooledTalkVar) /
    (talkDenom * talkDenom);
  const stage1Var =
    Math.min(ctx.stage1TermMaxVar, expSlope * expSlope * expPost.variance) +
    Math.min(ctx.stage1TermMaxVar, roomSlope * roomSlope * roomPost.variance);
  const scoreSdRaw = Math.sqrt(Math.max(0.0001, talkVar + stage1Var));
  const scoreSd = roundTo(scoreSdRaw, 2);

  const belowMedianProb = roundTo(
    normalCdf((config.elimination_median_score - rawScore) / Math.max(scoreSdRaw, 0.01)),
    4
  );
  const isLowCandidate =
    row.talkN >= config.elimination_min_n_eff &&
    belowMedianProb >= config.elimination_min_below_prob &&
    depthScore < config.niche_protect_depth_score;
  const isUnattended =
    row.expN >= config.unattended_min_exposure_n_eff &&
    wilsonUpper90(row.expK, row.expN) < config.unattended_max_open_rate_upper90;

  return {
    characterId: row.characterId,
    rawTalkUsers: row.rawTalkUsers,
    rawReturnUsers: row.rawReturnUsers,
    cumulativeVetEvidence: row.cumulativeVetEvidence,
    nEff: roundTo(row.talkN, 4),
    exposureNEff: roundTo(row.expN, 2),
    logDepthRaw: row.talkN > 0 ? clamp01(row.logDepthK / row.talkN) : null,
    logDepthPosterior: logdPost.mean,
    returnRateRaw: row.retN > 0 ? clamp01(row.retK / row.retN) : null,
    attractionScore,
    depthScore,
    valueScore,
    score,
    scoreSd,
    belowMedianProb,
    isLowCandidate,
    isUnattended,
    anchorVersion: config.anchor_version,
  };
}

export function computeQualityV2Scores(
  rows: readonly RawCardQualityV2Stats[],
  config: LobbyQualityV2Config = DEFAULT_LOBBY_QUALITY_V2_CONFIG
): CardQualityV2Score[] {
  const { anchors } = config;
  const stage1HalfPoints = 100 * config.attraction_weight * 0.5;
  const ctx: ScoringContext = {
    config,
    priors: resolvePlatformPriors(rows, anchors),
    pooledTalkVar: resolvePooledTalkerVariance(rows),
    expSlope: stage1HalfPoints / (anchors.exposure_open.high - anchors.exposure_open.low),
    roomSlope: stage1HalfPoints / (anchors.room_open.high - anchors.room_open.low),
    stage1TermMaxVar: 0.25 * stage1HalfPoints * stage1HalfPoints,
  };
  return rows.map((row) => scoreSingleCard(row, ctx));
}
