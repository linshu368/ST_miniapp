import { DEFAULT_LOBBY_RANKING_PARAMS, QUALIFIED_V2_QUALITY_VERSION } from '@miniapp/shared';
import { describe, expect, it } from 'vitest';
import {
  LOBBY_COLD_START_BAND_END,
  LOBBY_COLD_START_BAND_START,
  buildRecommendedOrder as buildOrder,
  resolveFeaturedIds as resolveFeatured,
  type BuildRecommendedOrderInput,
} from './recommended-ranking.js';
import type { CardScore } from './ranking-stats.js';

const FEATURED_COUNT = 8;

/** 主池门槛现在由排序分快照带进来；这一组用例锁的是排布规则，仍按内置默认门槛断言 */
const LOBBY_RANKING_MIN_SAMPLE = DEFAULT_LOBBY_RANKING_PARAMS.min_users;

function buildRecommendedOrder<T extends { id: string }>(
  input: Omit<BuildRecommendedOrderInput<T>, 'minSample'> & { minSample?: number }
): T[] {
  return buildOrder({ minSample: LOBBY_RANKING_MIN_SAMPLE, ...input });
}

function resolveFeaturedIds<T extends { id: string }>(
  operatorOrdered: readonly T[],
  scores: ReadonlyMap<string, CardScore>,
  count: number,
  minSample: number = LOBBY_RANKING_MIN_SAMPLE
): Set<string> {
  return resolveFeatured(operatorOrdered, scores, count, minSample);
}

function card(id: string) {
  return { id };
}

/** 样本达标的卡：只有分数不同 */
function mature(score: number): CardScore {
  return { score, sampleSize: 100 };
}

/** 样本不足的卡：分数再高也进不了主池 */
function cold(score = 100): CardScore {
  return { score, sampleSize: LOBBY_RANKING_MIN_SAMPLE - 1 };
}

/** 造 n 张卡，前 matureCount 张达标且分数递减，其余为冷启动卡 */
function fixture(total: number, matureCount: number) {
  const operatorOrdered = Array.from({ length: total }, (_, i) => card(`c${i}`));
  const scores = new Map<string, CardScore>();
  for (let i = 0; i < matureCount; i += 1) scores.set(`c${i}`, mature(total - i));
  return { operatorOrdered, scores };
}

describe('buildRecommendedOrder — 主池排序', () => {
  it('全量按分数降序，前八不再豁免运营顺序', () => {
    const operatorOrdered = Array.from({ length: 12 }, (_, i) => card(`c${i}`));
    const scores = new Map<string, CardScore>(
      // 运营顺序越靠后分数越高：若还有前八豁免，c0 就会留在第一位
      operatorOrdered.map((c, i) => [c.id, mature(i)])
    );

    const ordered = buildRecommendedOrder({ operatorOrdered, scores, seed: 1 });

    expect(ordered.map((c) => c.id)).toEqual([...operatorOrdered].reverse().map((c) => c.id));
  });

  it('同分回落到运营顺序', () => {
    const operatorOrdered = Array.from({ length: 10 }, (_, i) => card(`c${i}`));
    const scores = new Map<string, CardScore>(operatorOrdered.map((c) => [c.id, mature(50)]));

    const ordered = buildRecommendedOrder({ operatorOrdered, scores, seed: 7 });

    expect(ordered.map((c) => c.id)).toEqual(operatorOrdered.map((c) => c.id));
  });
});

describe('buildRecommendedOrder — 冷启动池', () => {
  it('样本不足的卡进冷启动池，分数再高也不进主池头部', () => {
    const operatorOrdered = Array.from({ length: 60 }, (_, i) => card(`c${i}`));
    const scores = new Map<string, CardScore>();
    for (let i = 0; i < 50; i += 1) scores.set(`c${i}`, mature(60 - i));
    // 后十张样本不足但分数满分
    for (let i = 50; i < 60; i += 1) scores.set(`c${i}`, cold());

    const ordered = buildRecommendedOrder({
      operatorOrdered,
      scores,
      protectedPrefix: FEATURED_COUNT,
      seed: 42,
    });

    const coldIds = new Set(Array.from({ length: 10 }, (_, i) => `c${50 + i}`));
    const bandStart = Math.round(LOBBY_COLD_START_BAND_START * 50);
    ordered.slice(0, bandStart).forEach((c) => {
      expect(coldIds.has(c.id)).toBe(false);
    });
  });

  it('完全没有评分记录的卡按冷启动处理', () => {
    const { operatorOrdered, scores } = fixture(40, 39);

    const ordered = buildRecommendedOrder({
      operatorOrdered,
      scores,
      protectedPrefix: FEATURED_COUNT,
      seed: 5,
    });

    const rank = ordered.findIndex((c) => c.id === 'c39');
    expect(rank).toBeGreaterThanOrEqual(Math.round(LOBBY_COLD_START_BAND_START * 39));
  });

  it('冷启动卡落在主池长度的 30%–60% 区间内', () => {
    const { operatorOrdered, scores } = fixture(80, 70);

    const ordered = buildRecommendedOrder({
      operatorOrdered,
      scores,
      protectedPrefix: FEATURED_COUNT,
      seed: 42,
    });

    const first = Math.round(LOBBY_COLD_START_BAND_START * 70);
    const last = Math.round(LOBBY_COLD_START_BAND_END * 70);
    for (let i = 70; i < 80; i += 1) {
      const position = ordered.findIndex((c) => c.id === `c${i}`);
      expect(position).toBeGreaterThanOrEqual(first);
      expect(position).toBeLessThanOrEqual(last);
    }
  });

  it('主池很短时冷启动卡也插不进金框区', () => {
    // 主池只有 10 张，30% 落在第 3 位——protectedPrefix 必须把它顶到第 8 位之后
    const operatorOrdered = Array.from({ length: 16 }, (_, i) => card(`c${i}`));
    const scores = new Map<string, CardScore>();
    for (let i = 0; i < 10; i += 1) scores.set(`c${i}`, mature(20 - i));

    const ordered = buildRecommendedOrder({
      operatorOrdered,
      scores,
      protectedPrefix: FEATURED_COUNT,
      seed: 3,
    });

    const coldIds = new Set(['c10', 'c11', 'c12', 'c13', 'c14', 'c15']);
    ordered.slice(0, FEATURED_COUNT).forEach((c) => {
      expect(coldIds.has(c.id)).toBe(false);
    });
  });

  it('冷启动卡多于区间宽度时向后撑开窗口，不挤占头部', () => {
    const operatorOrdered = Array.from({ length: 70 }, (_, i) => card(`c${i}`));
    const scores = new Map<string, CardScore>();
    for (let i = 0; i < 20; i += 1) scores.set(`c${i}`, mature(20 - i));

    const ordered = buildRecommendedOrder({
      operatorOrdered,
      scores,
      protectedPrefix: FEATURED_COUNT,
      seed: 11,
    });

    expect(ordered).toHaveLength(70);
    const coldIds = new Set(Array.from({ length: 50 }, (_, i) => `c${20 + i}`));
    ordered.slice(0, FEATURED_COUNT).forEach((c) => {
      expect(coldIds.has(c.id)).toBe(false);
    });
  });

  it('全部是冷启动卡时整体随机，不报错', () => {
    const operatorOrdered = Array.from({ length: 12 }, (_, i) => card(`c${i}`));
    const ordered = buildRecommendedOrder({
      operatorOrdered,
      scores: new Map(),
      protectedPrefix: FEATURED_COUNT,
      seed: 2,
    });

    expect(ordered).toHaveLength(12);
    expect(new Set(ordered.map((c) => c.id)).size).toBe(12);
  });
});

describe('buildRecommendedOrder — 随机性与完整性', () => {
  it('不传种子时每次调用重排，主池顺序保持不变', () => {
    const { operatorOrdered, scores } = fixture(80, 70);

    const runs = Array.from({ length: 12 }, () =>
      buildRecommendedOrder({ operatorOrdered, scores, protectedPrefix: FEATURED_COUNT })
    );

    // 冷卡位置逐次变化
    const signatures = new Set(runs.map((run) => run.map((c) => c.id).join(',')));
    expect(signatures.size).toBeGreaterThan(1);

    // 主池之间的相对顺序不受影响
    for (const run of runs) {
      const mainOrder = run.filter((c) => Number(c.id.slice(1)) < 70).map((c) => c.id);
      expect(mainOrder).toEqual(Array.from({ length: 70 }, (_, i) => `c${i}`));
    }
  });

  it('同一种子结果稳定，不同种子会重新洗牌', () => {
    const { operatorOrdered, scores } = fixture(80, 70);

    const build = (seed: number) =>
      buildRecommendedOrder({ operatorOrdered, scores, protectedPrefix: FEATURED_COUNT, seed })
        .map((c) => c.id)
        .join(',');

    expect(build(11)).toBe(build(11));
    expect(build(11)).not.toBe(build(12));
  });

  it('列表整体不丢卡也不重复', () => {
    const { operatorOrdered, scores } = fixture(55, 30);

    const ordered = buildRecommendedOrder({
      operatorOrdered,
      scores,
      protectedPrefix: FEATURED_COUNT,
      seed: 9,
    });

    expect(ordered).toHaveLength(55);
    expect(new Set(ordered.map((c) => c.id)).size).toBe(55);
  });
});

describe('resolveFeaturedIds', () => {
  it('取主池分数最高的前 N 张', () => {
    const operatorOrdered = Array.from({ length: 20 }, (_, i) => card(`c${i}`));
    const scores = new Map<string, CardScore>(operatorOrdered.map((c, i) => [c.id, mature(i)]));

    const featured = resolveFeaturedIds(operatorOrdered, scores, FEATURED_COUNT);

    expect(featured).toEqual(new Set(['c19', 'c18', 'c17', 'c16', 'c15', 'c14', 'c13', 'c12']));
  });

  it('与列表实际排出的前 N 个位置一致', () => {
    const { operatorOrdered, scores } = fixture(80, 70);

    const featured = resolveFeaturedIds(operatorOrdered, scores, FEATURED_COUNT);
    const ordered = buildRecommendedOrder({
      operatorOrdered,
      scores,
      protectedPrefix: FEATURED_COUNT,
      seed: 4,
    });

    expect(new Set(ordered.slice(0, FEATURED_COUNT).map((c) => c.id))).toEqual(featured);
  });

  it('冷启动卡永远拿不到金框', () => {
    const operatorOrdered = Array.from({ length: 10 }, (_, i) => card(`c${i}`));
    const scores = new Map<string, CardScore>();
    scores.set('c0', mature(1));
    for (let i = 1; i < 10; i += 1) scores.set(`c${i}`, cold());

    expect(resolveFeaturedIds(operatorOrdered, scores, FEATURED_COUNT)).toEqual(new Set(['c0']));
  });
});

describe('金框与列表一致', () => {
  it('金框口径与列表实际排出的前八一致', () => {
    const { operatorOrdered, scores } = fixture(80, 70);

    const featured = resolveFeaturedIds(operatorOrdered, scores, FEATURED_COUNT);
    const ordered = buildRecommendedOrder({
      operatorOrdered,
      scores,
      protectedPrefix: FEATURED_COUNT,
      seed: 4,
    });

    expect(new Set(ordered.slice(0, FEATURED_COUNT).map((c) => c.id))).toEqual(featured);
  });
});
describe('主池门槛跟着排序分快照走', () => {
  const operatorOrdered = Array.from({ length: 6 }, (_, i) => card(`c${i}`));
  // 六张卡样本量都是 10：门槛 20 时全是冷启动卡，门槛 5 时全进主池
  const scores = new Map<string, CardScore>(
    operatorOrdered.map((c, i) => [c.id, { score: 100 - i, sampleSize: 10 }])
  );

  it('门槛高于样本量时整批走冷启动随机', () => {
    const runs = Array.from({ length: 12 }, () =>
      buildOrder({ operatorOrdered, scores, minSample: 20 })
        .map((c) => c.id)
        .join(',')
    );
    expect(new Set(runs).size).toBeGreaterThan(1);
    expect(resolveFeatured(operatorOrdered, scores, FEATURED_COUNT, 20).size).toBe(0);
  });

  it('门槛低于样本量时整批按分数降序，顺序确定', () => {
    const ordered = buildOrder({ operatorOrdered, scores, minSample: 5 });
    expect(ordered.map((c) => c.id)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c5']);
  });
});

describe('3:1 定比穿插与四层归档排布（now 启用，消除冷卡洪峰断层墙）', () => {
  const now = Date.parse('2026-12-10T10:00:00.000Z');
  const day = 86_400_000;

  it('实盘千卡规模（127成熟 + 875冷卡）不发生冷卡洪峰倒灌：合格成熟卡全部留在前148位，每屏3:1穿插新锐卡，停滞老冷卡与<40差卡沉底', () => {
    const reliableMature = Array.from({ length: 110 }, (_, i) => ({
      id: `mat-good-${i}`,
      listedAtMs: now - 45 * day,
    }));
    const lowMature = Array.from({ length: 17 }, (_, i) => ({
      id: `mat-poor-${i}`,
      listedAtMs: now - 60 * day,
    }));
    const risingCold = Array.from({ length: 211 }, (_, i) => ({
      id: `rising-${i}`,
      listedAtMs: i < 100 ? now - 4 * day : now - 25 * day,
    }));
    const regularCold = Array.from({ length: 179 }, (_, i) => ({
      id: `regular-${i}`,
      listedAtMs: now - 20 * day,
    }));
    const stagnantCold = Array.from({ length: 480 }, (_, i) => ({
      id: `stagnant-${i}`,
      listedAtMs: now - 75 * day,
    }));
    const unattendedCold = Array.from({ length: 5 }, (_, i) => ({
      id: `unattended-${i}`,
      listedAtMs: now - 50 * day,
    }));

    const operatorOrdered = [
      ...reliableMature,
      ...lowMature,
      ...risingCold,
      ...regularCold,
      ...stagnantCold,
      ...unattendedCold,
    ];
    const scores = new Map<string, CardScore>();
    reliableMature.forEach((c, i) => {
      scores.set(c.id, {
        score: 88 - i * (47 / 110),
        sampleSize: 20,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      });
    });
    lowMature.forEach((c, i) => {
      scores.set(c.id, {
        score: 36 - i,
        sampleSize: 15,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      });
    });
    risingCold.forEach((c, i) => {
      scores.set(c.id, {
        score: i < 100 ? 50 : 63,
        sampleSize: i < 100 ? 0.5 : 3.2,
        exposureNEff: 18,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      });
    });
    regularCold.forEach((c) => {
      scores.set(c.id, {
        score: 49,
        sampleSize: 1.2,
        exposureNEff: 22,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      });
    });
    stagnantCold.forEach((c) => {
      scores.set(c.id, {
        score: 48,
        sampleSize: 0.4,
        exposureNEff: 70,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      });
    });
    unattendedCold.forEach((c) => {
      scores.set(c.id, {
        score: 45,
        sampleSize: 0,
        exposureNEff: 180,
        isUnattended: true,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      });
    });

    const ordered = buildOrder({
      operatorOrdered,
      scores,
      minSample: 8,
      protectedPrefix: FEATURED_COUNT,
      seed: 19,
      now,
    });

    expect(ordered).toHaveLength(1002);
    expect(new Set(ordered.map((c) => c.id)).size).toBe(1002);

    // 1. 金框前 8 严格等于全局最高分前 8
    const featured = resolveFeatured(operatorOrdered, scores, FEATURED_COUNT, 8);
    expect(new Set(ordered.slice(0, FEATURED_COUNT).map((c) => c.id))).toEqual(featured);

    // 2. 第 9 位起按每屏「3 张 40+ 成熟卡 + 1 张新锐/苗子卡」均匀穿插：
    //    第 12 位（index 11）、第 16 位（index 15）、第 20 位（index 19）均为新锐卡
    expect(ordered[11]!.id.startsWith('rising-')).toBe(true);
    expect(ordered[15]!.id.startsWith('rising-')).toBe(true);
    expect(ordered[19]!.id.startsWith('rising-')).toBe(true);

    // 3. 全部 110 张 40+ 合格成熟卡均在前 144 位内排完（绝不被 875 张冷卡挤到第 900 位以后）
    const lastReliableIdx = Math.max(
      ...reliableMature.map((c) => ordered.findIndex((item) => item.id === c.id))
    );
    expect(lastReliableIdx).toBeLessThan(145);

    // 4. 停滞老冷卡（>30d）、成熟差卡（<40）和无人问津卡全部沉淀在活跃普通冷卡之后
    const lastRegularIdx = Math.max(
      ...regularCold.map((c) => ordered.findIndex((item) => item.id === c.id))
    );
    const firstStagnantIdx = Math.min(
      ...stagnantCold.map((c) => ordered.findIndex((item) => item.id === c.id))
    );
    const firstLowMatureIdx = Math.min(
      ...lowMature.map((c) => ordered.findIndex((item) => item.id === c.id))
    );
    const firstUnattendedIdx = Math.min(
      ...unattendedCold.map((c) => ordered.findIndex((item) => item.id === c.id))
    );
    expect(firstStagnantIdx).toBeGreaterThan(lastRegularIdx);
    expect(firstLowMatureIdx).toBeGreaterThan(firstStagnantIdx);
    expect(firstUnattendedIdx).toBe(ordered.length - unattendedCold.length);
  });

  it('总分 >= 40 但留存过低（depthScore < 34）的成熟卡沉入末尾归档段，早期留存偏弱（n_eff >= 2.5 & depthScore < 38）的新卡退出 3:1 快车道', () => {
    const healthyMature = Array.from({ length: 12 }, (_, i) => ({
      id: `healthy-mat-${i}`,
      listedAtMs: now - 30 * day,
    }));
    const poorRetentionMature = { id: 'cover-carried-low-depth', listedAtMs: now - 30 * day };
    const earlyWeakNewCard = { id: 'fresh-weak-depth', listedAtMs: now - 3 * day };
    const healthyNewCard = { id: 'fresh-good-depth', listedAtMs: now - 3 * day };
    const stagnantOldCold = { id: 'stagnant-old', listedAtMs: now - 60 * day };

    const operatorOrdered = [
      ...healthyMature,
      poorRetentionMature,
      earlyWeakNewCard,
      healthyNewCard,
      stagnantOldCold,
    ];
    const scores = new Map<string, CardScore>();
    healthyMature.forEach((c, i) => {
      scores.set(c.id, {
        score: 82 - i * 2,
        sampleSize: 18,
        depthScore: 62,
        qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
      });
    });
    scores.set(poorRetentionMature.id, {
      score: 47,
      sampleSize: 16,
      depthScore: 27,
      qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
    });
    scores.set(earlyWeakNewCard.id, {
      score: 45,
      sampleSize: 3.1,
      depthScore: 28,
      exposureNEff: 16,
      qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
    });
    scores.set(healthyNewCard.id, {
      score: 56,
      sampleSize: 2.0,
      depthScore: 60,
      exposureNEff: 14,
      qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
    });
    scores.set(stagnantOldCold.id, {
      score: 48,
      sampleSize: 0.3,
      exposureNEff: 70,
      qualityVersion: QUALIFIED_V2_QUALITY_VERSION,
    });

    const ordered = buildOrder({
      operatorOrdered,
      scores,
      minSample: 8,
      protectedPrefix: FEATURED_COUNT,
      seed: 7,
      now,
    });
    const ids = ordered.map((c) => c.id);

    // healthyNewCard stays in the 3:1 interleaved discovery stream right after the 8-card protected prefix (index 11)
    expect(ids.indexOf(healthyNewCard.id)).toBe(11);
    // earlyWeakNewCard exits the 3:1 rising stream and sits in regularCold after all healthy mature cards
    expect(ids.indexOf(earlyWeakNewCard.id)).toBeGreaterThan(
      Math.max(...healthyMature.map((c) => ids.indexOf(c.id)))
    );
    // poorRetentionMature (score 47, depthScore 27) sinks to lowMature behind stagnantOldCold
    expect(ids.indexOf(poorRetentionMature.id)).toBeGreaterThan(ids.indexOf(stagnantOldCold.id));
  });
});
