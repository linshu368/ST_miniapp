import { describe, expect, it } from 'vitest';
import { DEFAULT_NOVEL_FEED_CONFIG } from '@miniapp/shared';
import {
  beijingDayIndex,
  hashText,
  hotPeriod,
  personalOrder,
  pickHot,
  qualityWeight,
} from './ranking.js';

const N = 400;
const ids = Array.from(
  { length: N },
  (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
);
const idHashes = Uint32Array.from(ids, (id) => hashText(id));
const equal = new Float64Array(N).fill(1);
const order = (seedText: string, weights = equal, demoted: (i: number) => boolean = () => false) =>
  Array.from(personalOrder({ weights, idHashes, seedText, demoted, seenFactor: 0.3 }));
const meanRank = (lists: number[][], target: (i: number) => boolean) => {
  let sum = 0;
  let count = 0;
  for (const list of lists)
    list.forEach((item, rank) => {
      if (target(item)) {
        sum += rank;
        count += 1;
      }
    });
  return sum / count;
};

describe('personalOrder', () => {
  it('is stable for the same user and day, and changes across days and users', () => {
    const a = order('u1|20000');
    expect(order('u1|20000')).toEqual(a);
    expect(new Set(a)).toEqual(new Set(ids.map((_, i) => i)));
    const nextDay = order('u1|20001').slice(0, 30);
    const otherUser = order('u2|20000').slice(0, 30);
    expect(a.slice(0, 30).filter((i) => nextDay.includes(i)).length).toBeLessThan(10);
    expect(a.slice(0, 30).filter((i) => otherUser.includes(i)).length).toBeLessThan(10);
  });

  it('does not depend on catalog row order (random draw is keyed by novel id)', () => {
    const reversedHashes = Uint32Array.from([...idHashes].reverse());
    const forward = order('u1|20000').map((i) => ids[i]);
    const backward = Array.from(
      personalOrder({
        weights: equal,
        idHashes: reversedHashes,
        seedText: 'u1|20000',
        demoted: () => false,
        seenFactor: 0.3,
      }),
      (i) => ids[N - 1 - i]
    );
    expect(backward).toEqual(forward);
  });

  it('puts higher-quality novels earlier on average', () => {
    const weights = Float64Array.from(ids, (_, i) =>
      qualityWeight(i < N / 2 ? 999 : 100, 0, DEFAULT_NOVEL_FEED_CONFIG)
    );
    const lists = Array.from({ length: 50 }, (_, u) => order(`u${u}|20000`, weights));
    expect(meanRank(lists, (i) => i < N / 2)).toBeLessThan(
      meanRank(lists, (i) => i >= N / 2) * 0.6
    );
  });

  it('demotes read or liked novels without removing them', () => {
    const demoted = (i: number) => i % 4 === 0;
    const lists = Array.from({ length: 50 }, (_, u) => order(`u${u}|20000`, equal, demoted));
    expect(lists.every((list) => list.length === N)).toBe(true);
    expect(meanRank(lists, demoted)).toBeGreaterThan(meanRank(lists, (i) => !demoted(i)));
  });

  it('sorts zero-weight novels last and keeps a valid order', () => {
    const weights = Float64Array.from(ids, (_, i) => (i < 5 ? 0 : 1));
    const list = order('u1|20000', weights);
    expect(new Set(list.slice(-5))).toEqual(new Set([0, 1, 2, 3, 4]));
  });
});

describe('qualityWeight', () => {
  it('counts each platform like as platform_like_weight stars', () => {
    const config = { ...DEFAULT_NOVEL_FEED_CONFIG, alpha: 1 };
    expect(qualityWeight(100, 2, config)).toBe(
      100 + 2 * config.platform_like_weight + config.base_weight
    );
  });
});

describe('hot list', () => {
  it('rotates every N Beijing days and is uniform over candidates', () => {
    // 2026-11-30 15:59:59Z = 23:59:59 北京；16:00:00Z = 次日 00:00 北京
    const before = Date.parse('2026-11-30T15:59:59Z');
    const after = Date.parse('2026-11-30T16:00:00Z');
    expect(beijingDayIndex(after) - beijingDayIndex(before)).toBe(1);
    expect(hotPeriod(before, 3)).toBe(Math.floor(beijingDayIndex(before) / 3));
  });

  it('picks a fixed set per period, bounded by size and candidate count', () => {
    const candidates = ids.map((_, i) => i).filter((i) => i % 2 === 0);
    const first = pickHot({ candidates, idHashes, period: 7, size: 20 });
    expect(pickHot({ candidates, idHashes, period: 7, size: 20 })).toEqual(first);
    expect(first).toHaveLength(20);
    expect(first.every((i) => i % 2 === 0)).toBe(true);
    const next = pickHot({ candidates, idHashes, period: 8, size: 20 });
    expect(next.filter((i) => first.includes(i)).length).toBeLessThan(10);
    expect(pickHot({ candidates: [1, 3], idHashes, period: 7, size: 20 })).toHaveLength(2);
  });
});
