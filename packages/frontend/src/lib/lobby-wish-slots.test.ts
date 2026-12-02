import { describe, expect, it } from 'vitest';

import { lobbyWishSlots } from './lobby-wish-slots';

describe('lobbyWishSlots', () => {
  it('第一张落在第 5～8 个格子，之后每隔 12～18 张角色卡', () => {
    const firsts = new Set<number>();
    const gaps = new Set<number>();
    for (let seed = 1; seed <= 2000; seed += 1) {
      const slots = [...lobbyWishSlots(seed, 200)];
      expect(slots[0]).toBeGreaterThanOrEqual(4);
      expect(slots[0]).toBeLessThanOrEqual(7);
      firsts.add(slots[0]!);
      for (let i = 1; i < slots.length; i += 1) {
        const gap = slots[i]! - slots[i - 1]!;
        expect(gap).toBeGreaterThanOrEqual(12);
        expect(gap).toBeLessThanOrEqual(18);
        gaps.add(gap);
      }
    }
    // 范围两端都取得到，不是固定间隔。
    expect([...firsts].sort((a, b) => a - b)).toEqual([4, 5, 6, 7]);
    expect(Math.min(...gaps)).toBe(12);
    expect(Math.max(...gaps)).toBe(18);
  });

  it('同一个种子位置不变，分批加载时已出现的位置不动', () => {
    const short = [...lobbyWishSlots(42, 30)];
    const long = [...lobbyWishSlots(42, 120)];
    expect(long.slice(0, short.length)).toEqual(short);
  });

  it('只插在后面还有角色卡的位置；卡太少不出现', () => {
    expect(lobbyWishSlots(7, 0).size).toBe(0);
    expect(lobbyWishSlots(7, 4).size).toBe(0);
    for (let seed = 1; seed <= 200; seed += 1) {
      for (const slot of lobbyWishSlots(seed, 20)) expect(slot).toBeLessThan(20);
    }
  });
});
