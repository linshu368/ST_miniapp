// 首页「推荐」页全局底表排序 v3.2：
// - 金框保护区（前 protectedPrefix 位，默认前 8 位）严格锁定主池最高分；
// - 传入当前时间 now 的正式路径下，彻底消除「冷启动卡远多于成熟卡时的 600 张纯冷卡断层墙」：
//   1. 主力浏览段（第 9 位起）：按每屏 4 张「3 张 40+ 合格成熟卡 + 1 张新锐/高潜苗子卡」定比均匀穿插，
//      既保证所有合格成熟卡都不会被挤到百名开外，又让新锐卡从第 3 屏起持续均匀获客；
//   2. 新锐扩展段：剩余近 14 天新卡与早期高潜苗子卡（按新鲜度与早期 UCB 潜力加权随机）；
//   3. 活跃常规冷卡段：上架 ≤ 30 天或已有初步有效反馈的普通冷启动卡随机轮换；
//   4. 末尾沉淀段：上架 > 30 天仍 n_eff < 2 的停滞老冷卡 / 早期扑街卡 → 成熟低分待淘汰卡（score < 40） → 无人问津卡（isUnattended）。

import type { CardScore } from './ranking-stats.js';
import {
  createSeededRng,
  explorationPriorityWeight,
  hasAcceptableMatureRetention,
  interleavePaced,
  isRisingDiscoveryCard,
  isStagnantColdCard,
  LOBBY_MATURE_TO_RISING_PACE,
  RELIABLE_SCORE,
  ucbMatureQualityScore,
  weightedPermutation,
} from './recommendation-ranking.js';

/** 兼容未传 now 的纯比例冷启动插入区间（历史单测契约） */
export const LOBBY_COLD_START_BAND_START = 0.3;
export const LOBBY_COLD_START_BAND_END = 0.6;
export { LOBBY_MATURE_TO_RISING_PACE };

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  return items
    .map((item) => ({ item, key: rng() }))
    .sort((a, b) => a.key - b.key)
    .map((entry) => entry.item);
}

interface Partitioned<T> {
  /** 样本达标，按有效质量分（含小样本 UCB 补偿）降序排好 */
  main: T[];
  /** 样本不足，等待分层穿插或随机插入 */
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
  /** 主池硬门槛（n_eff >= minSample），由调用方从排序分快照带入 */
  minSample: number;
  /** 冷启动卡不得插入的头部长度（即金框区，默认 8） */
  protectedPrefix?: number;
  /** 省略则每次调用重新随机；单测传固定值以复现 */
  seed?: number;
  /** 传入当前时间戳时，启用 3:1 定比穿插 + 四层沉淀排布（防止海量冷卡把合格成熟卡挤到百名开外） */
  now?: number;
}

function insertLegacyColdBand<T>(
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

export function buildRecommendedOrder<T extends { id: string; listedAtMs?: number }>(
  input: BuildRecommendedOrderInput<T>
): T[] {
  const { operatorOrdered, scores, minSample, protectedPrefix = 0, seed, now } = input;

  const { main, cold } = partition(operatorOrdered, scores, minSample);
  const rng = createSeededRng(seed ?? Math.floor(Math.random() * 0x1_0000_0000));
  if (now === undefined) {
    return insertLegacyColdBand(
      main,
      shuffle(cold, rng),
      LOBBY_COLD_START_BAND_START,
      LOBBY_COLD_START_BAND_END,
      protectedPrefix,
      rng
    );
  }

  const safePrefix = Math.max(0, Math.min(protectedPrefix, main.length));
  const protectedHead = main.slice(0, safePrefix);
  const reliableRest: T[] = [];
  const lowMature: T[] = [];
  for (const item of main.slice(safePrefix)) {
    const stat = scores.get(item.id);
    if (
      !stat ||
      (ucbMatureQualityScore(stat, minSample) >= RELIABLE_SCORE &&
        hasAcceptableMatureRetention(stat))
    ) {
      reliableRest.push(item);
    } else {
      lowMature.push(item);
    }
  }

  const rising: T[] = [];
  const regularCold: T[] = [];
  const stagnantCold: T[] = [];
  const unattendedTail: T[] = [];
  for (const item of cold) {
    const stat = scores.get(item.id);
    if (stat?.isUnattended) {
      unattendedTail.push(item);
    } else if (isRisingDiscoveryCard(item, stat, now)) {
      rising.push(item);
    } else if (isStagnantColdCard(item, stat, now)) {
      stagnantCold.push(item);
    } else {
      regularCold.push(item);
    }
  }

  const weightedRising = weightedPermutation(
    rising,
    (item) => explorationPriorityWeight(item, scores.get(item.id), now),
    rng
  );
  const interleavedDiscovery = interleavePaced(
    reliableRest,
    weightedRising,
    LOBBY_MATURE_TO_RISING_PACE
  );

  return [
    ...protectedHead,
    ...interleavedDiscovery,
    ...shuffle(regularCold, rng),
    ...shuffle(stagnantCold, rng),
    ...lowMature,
    ...shuffle(unattendedTail, rng),
  ];
}
