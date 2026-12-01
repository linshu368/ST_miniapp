/**
 * 小说列表排序（纯函数，无 IO）。
 *
 * 全部小说：每人每天一次质量加权随机顺序（Efraimidis–Spirakis 加权无放回抽样）。
 *   key = ln(u) / w，u 由「用户 + 北京日期 + 小说 ID」哈希得到；key 越接近 0 越靠前。
 *   同人同天顺序稳定（翻页、返回不乱跳），隔天整体换；随机数只依赖小说 ID，
 *   与目录行序、进程、快照刷新无关，所以多副本、新批次导入都不会打乱当天顺序。
 * 热门榜：全站同一份，每 N 天换一次，从高星标池里等概率抽取。
 *
 * 用 32 位整数哈希 + 对数而不是加密哈希 + 开方：1 万本单次排序约 2ms。
 */
import type { NovelFeedConfig } from '@miniapp/shared';

const DAY_MS = 86_400_000;
const BEIJING_OFFSET_MS = 8 * 3_600_000;

/** 32 位整数混合（splitmix 风格），分布足够均匀，比 crypto 快两个数量级 */
export function mix32(value: number): number {
  let x = value | 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

/** 字符串 → 32 位种子（FNV-1a） */
export function hashText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 北京时间自 epoch 起的天数：每天 00:00（北京）换一次顺序 */
export function beijingDayIndex(nowMs: number): number {
  return Math.floor((nowMs + BEIJING_OFFSET_MS) / DAY_MS);
}

/** 质量权重：(来源星标 + 本站喜欢 × 权重 + 基数) ^ alpha */
export function qualityWeight(stars: number, platformLikes: number, config: NovelFeedConfig) {
  const base = Math.max(0, stars) + Math.max(0, platformLikes) * config.platform_like_weight;
  return (base + config.base_weight) ** config.alpha;
}

/** (0,1) 开区间均匀数，避免 ln(0) */
function unit(seed: number, idHash: number): number {
  return (mix32(seed ^ idHash) + 1) / 4294967297;
}

/**
 * 个人顺序。返回目录下标数组（新数组，调用方可任意过滤）。
 * demoted(i) 为真（读过 / 已喜欢）时权重乘 seenFactor，往后放但不剔除。
 */
export function personalOrder(input: {
  weights: Float64Array;
  idHashes: Uint32Array;
  seedText: string;
  demoted: (index: number) => boolean;
  seenFactor: number;
}): Uint32Array {
  const { weights, idHashes, demoted, seenFactor } = input;
  const n = weights.length;
  const seed = hashText(input.seedText);
  const keys = new Float64Array(n);
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const base = weights[i] ?? 0;
    const w = demoted(i) ? base * seenFactor : base;
    // 权重为 0 时排到最后。不用 -Infinity：两个 -Infinity 相减得 NaN 会搞乱排序
    keys[i] = w > 0 ? Math.log(unit(seed, idHashes[i] ?? 0)) / w : -Number.MAX_VALUE;
    order[i] = i;
  }
  order.sort((a, b) => (keys[b] ?? 0) - (keys[a] ?? 0));
  return order;
}

/** 热门榜周期：北京日期按 rotationDays 分段 */
export function hotPeriod(nowMs: number, rotationDays: number): number {
  return Math.floor(beijingDayIndex(nowMs) / Math.max(1, rotationDays));
}

/** 从候选下标里等概率抽 size 个（按周期固定）；候选不足时全部返回 */
export function pickHot(input: {
  candidates: readonly number[];
  idHashes: Uint32Array;
  period: number;
  size: number;
}): number[] {
  const seed = hashText(`hot|${input.period}`);
  return [...input.candidates]
    .map((index) => ({ index, key: mix32(seed ^ (input.idHashes[index] ?? 0)) }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .slice(0, input.size)
    .map((item) => item.index);
}
