// 首页「推荐」页排序 v3：运营固定位 + 剩余全量按排序分降序 + 样本不足的冷启动卡随机插入中段。
//
// 与 v2 的两处根本差别：
//   1. 冷启动卡的位置每次请求都重排，不再按自然日固定。大厅取数两跳都是 no-store，
//      前端 Next 路由代理带 cache: 'no-store'，所以后端不设缓存就真的每次生效。
//   2. 固定位从「sort_order 的前八」改成运营在平台上点选的一批 id（093 起）。
//      v3 初版把固定位整个删了，实践下来运营需要主推位，于是加回来——但只占前面几个位置，
//      第九张起仍然完全按分数跑，两套机制不再互相覆盖。
//      固定位为空时行为与 v3 初版逐字一致。

import { QUALIFIED_V2_QUALITY_VERSION } from '@miniapp/shared';
import type { CardScore } from './ranking-stats.js';
import { ucbMatureQualityScore } from './recommendation-ranking.js';

/** 常规冷启动卡的插入区间，按主池长度的比例取，闭区间 */
export const LOBBY_COLD_START_BAND_START = 0.3;
export const LOBBY_COLD_START_BAND_END = 0.6;
/** 新上架（≤14天）及早期高潜苗子卡的前置发现区间（紧随金框保护区之后，第2屏即可见） */
export const LOBBY_RISING_COLD_BAND_START = 0.1;
export const LOBBY_RISING_COLD_BAND_END = 0.35;
const RISING_FRESH_WINDOW_MS = 14 * 86_400_000;

/** mulberry32：种子相同则序列相同，保证单测可复现 */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  return items
    .map((item) => ({ item, key: rng() }))
    .sort((a, b) => a.key - b.key)
    .map((entry) => entry.item);
}

interface Partitioned<T> {
  /** 样本达标，按分数降序排好 */
  main: T[];
  /** 样本不足，等待随机插入 */
  cold: T[];
}

/**
 * 分池并给主池排序。
 * 同分回落到运营顺序：没有表现差异时列表不该来回跳动。
 */
function partition<T extends { id: string; listedAtMs?: number }>(
  operatorOrdered: readonly T[],
  scores: ReadonlyMap<string, CardScore>,
  minSample: number
): Partitioned<T> {
  const mature: Array<{ item: T; score: number; operatorIndex: number }> = [];
  const cold: T[] = [];

  operatorOrdered.forEach((item, operatorIndex) => {
    const stat = scores.get(item.id);
    if (stat && stat.sampleSize >= minSample) {
      mature.push({ item, score: ucbMatureQualityScore(stat, minSample), operatorIndex });
    } else {
      cold.push(item);
    }
  });

  mature.sort((a, b) =>
    b.score === a.score ? a.operatorIndex - b.operatorIndex : b.score - a.score
  );

  return { main: mature.map((entry) => entry.item), cold };
}

/**
 * 金框位对应的角色 id：主池（样本达标、按分数排序）的前 N。
 * 用主池的前 N 而不是最终列表的前 N 个位置——主池顺序是确定的，
 * 这样大厅列表与角色详情页对同一张卡的判断不会打架。
 * buildRecommendedOrder 会保证冷启动卡插不进这段头部，两种口径因此始终一致。
 */
export function resolveFeaturedIds<T extends { id: string }>(
  operatorOrdered: readonly T[],
  scores: ReadonlyMap<string, CardScore>,
  count: number,
  minSample: number
): Set<string> {
  const limit = Math.max(0, count);
  const { main } = partition(operatorOrdered, scores, minSample);
  return new Set(main.slice(0, limit).map((item) => item.id));
}

export interface BuildRecommendedOrderInput<T> {
  /** 运营配置顺序（sort_order 升序），同分时的次级顺序以它为准 */
  operatorOrdered: readonly T[];
  scores: ReadonlyMap<string, CardScore>;
  /**
   * 主池硬门槛（X_D）。由调用方从排序分快照里带过来，不在这里读配置——
   * 分池门槛必须和这批分数是同一版参数算出来的。
   */
  minSample: number;
  /**
   * 冷启动卡不得插入的头部长度，即金框区。
   * 主池很短时 30% 会落进前八，让随机卡拿到金框——挡住这种情况，
   * 也让 resolveFeaturedIds 的「主池前 N」与列表的「位置前 N」始终指同一批卡。
   */
  protectedPrefix?: number;
  /** 省略则每次调用重新随机；单测传固定值以复现 */
  seed?: number;
  /** 传入当前时间戳时，启用新上架（≤14天）与早期高潜苗子卡的前置第2屏发现窗口 */
  now?: number;
}

function isRisingColdCard(
  item: { id: string; listedAtMs?: number },
  stat: CardScore | undefined,
  now: number | undefined
): boolean {
  if (now === undefined || stat?.isUnattended) return false;
  if (stat && stat.sampleSize >= 4 && stat.score < 32) return false;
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

function insertColdBand<T>(
  base: readonly T[],
  coldQueue: readonly T[],
  bandStartRatio: number,
  bandEndRatio: number,
  protectedPrefix: number,
  rng: () => number
): T[] {
  if (base.length === 0) return [...coldQueue];
  if (coldQueue.length === 0) return [...base];

  const firstSlot = Math.min(
    Math.max(protectedPrefix, Math.round(bandStartRatio * base.length)),
    base.length
  );
  const lastSlot = Math.round(bandEndRatio * base.length);
  const windowSize = Math.max(lastSlot - firstSlot + 1, coldQueue.length);
  const candidates: number[] = [];
  for (let offset = 0; offset < windowSize; offset += 1) candidates.push(firstSlot + offset);
  const slots = new Set(shuffle(candidates, rng).slice(0, coldQueue.length));

  const ordered: T[] = [];
  let coldIndex = 0;
  let baseIndex = 0;
  const total = base.length + coldQueue.length;

  for (let position = 0; position < total; position += 1) {
    const coldTurn = slots.has(position) && coldIndex < coldQueue.length;
    if (coldTurn || baseIndex >= base.length) {
      const item = coldQueue[coldIndex];
      if (item !== undefined) {
        coldIndex += 1;
        ordered.push(item);
        continue;
      }
    }
    const baseItem = base[baseIndex];
    if (baseItem !== undefined) {
      baseIndex += 1;
      ordered.push(baseItem);
    }
  }
  return ordered;
}

/**
 * 排序规则：
 * 1. 样本达标（n_eff ≥ minSample）的进主池，按有效质量分（含新晋好卡小样本 UCB 补偿）降序；
 * 2. 传入 now 时，近 14 天新上架或早期高潜苗子（n_eff >= 1 & score >= 55）随机插入 10%–35% 前置发现带（严守金框保护区）；
 * 3. 其余常规冷启动卡随机插入 30%–60% 中段，无人问津卡（isUnattended）退至末尾。
 */
export function buildRecommendedOrder<T extends { id: string; listedAtMs?: number }>(
  input: BuildRecommendedOrderInput<T>
): T[] {
  const { operatorOrdered, scores, minSample, protectedPrefix = 0, seed, now } = input;

  const { main, cold } = partition(operatorOrdered, scores, minSample);
  const rng = createRng(seed ?? Math.floor(Math.random() * 0x1_0000_0000));
  if (now === undefined) {
    return insertColdBand(
      main,
      shuffle(cold, rng),
      LOBBY_COLD_START_BAND_START,
      LOBBY_COLD_START_BAND_END,
      protectedPrefix,
      rng
    );
  }

  const rising: T[] = [];
  const regular: T[] = [];
  const unattendedTail: T[] = [];
  for (const item of cold) {
    const stat = scores.get(item.id);
    if (stat?.isUnattended) {
      unattendedTail.push(item);
    } else if (isRisingColdCard(item, stat, now)) {
      rising.push(item);
    } else {
      regular.push(item);
    }
  }

  const withRegular = insertColdBand(
    main,
    shuffle(regular, rng),
    LOBBY_COLD_START_BAND_START,
    LOBBY_COLD_START_BAND_END,
    protectedPrefix,
    rng
  );
  const withRising = insertColdBand(
    withRegular,
    shuffle(rising, rng),
    LOBBY_RISING_COLD_BAND_START,
    LOBBY_RISING_COLD_BAND_END,
    protectedPrefix,
    rng
  );
  return [...withRising, ...shuffle(unattendedTail, rng)];
}
