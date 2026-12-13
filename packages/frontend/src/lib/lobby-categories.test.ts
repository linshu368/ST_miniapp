import { describe, expect, it } from 'vitest';

import {
  ALL_LOBBY_CATEGORIES,
  getLobbyCategory,
  isLobbyCategoryId,
  LOBBY_PRIMARY_CATEGORIES,
  LOBBY_SECONDARY_CATEGORIES,
  matchesLobbyCategory,
  normalizeLobbyCategoryId,
} from './lobby-categories';

describe('lobby-categories', () => {
  it('keeps primary categories concise (2-3 chars) and distinct from secondary labels', () => {
    expect(LOBBY_PRIMARY_CATEGORIES.map((item) => item.label)).toEqual([
      '调教',
      'NTR',
      '乱伦',
      '纯爱',
      '足控',
      '大世界',
      '后宫',
      '御姐',
      '校园',
      '反差',
      '古风',
      '都市',
      '女性向',
    ]);

    for (const primary of LOBBY_PRIMARY_CATEGORIES) {
      expect(Array.from(primary.label).length).toBeLessThanOrEqual(3);
    }

    const primaryLabels = new Set(LOBBY_PRIMARY_CATEGORIES.map((item) => item.label));
    for (const secondary of LOBBY_SECONDARY_CATEGORIES) {
      expect(primaryLabels.has(secondary.label)).toBe(false);
    }

    const ids = new Set(ALL_LOBBY_CATEGORIES.map((item) => item.id));
    expect(ids.size).toBe(ALL_LOBBY_CATEGORIES.length);
  });

  it('aggregates synonyms accurately without false substring matches', () => {
    expect(matchesLobbyCategory(['修仙', '单人卡'], 'gufeng')).toBe(true);
    expect(matchesLobbyCategory(['仙侠古风'], 'gufeng')).toBe(true);
    expect(matchesLobbyCategory(['开放世界', '高自由度'], 'world')).toBe(true);
    expect(matchesLobbyCategory(['#S向(攻/抖S)'], 'tiaojiao')).toBe(true);
    expect(matchesLobbyCategory(['ntl'], 'ntr')).toBe(true);

    // Must not falsely match negated freeform tags via substring
    expect(matchesLobbyCategory(['纯爱无NTR'], 'ntr')).toBe(false);
    expect(matchesLobbyCategory(['不可调教'], 'tiaojiao')).toBe(false);
    expect(matchesLobbyCategory([], 'chunai')).toBe(false);
    expect(matchesLobbyCategory([], null)).toBe(true);
  });

  it('validates and normalizes stored category ids safely', () => {
    expect(isLobbyCategoryId('tiaojiao')).toBe(true);
    expect(isLobbyCategoryId('heisi')).toBe(true);
    expect(isLobbyCategoryId('unknown-tag')).toBe(false);
    expect(normalizeLobbyCategoryId('world')).toBe('world');
    expect(normalizeLobbyCategoryId('invalid')).toBeNull();
    expect(normalizeLobbyCategoryId(null)).toBeNull();
    expect(getLobbyCategory('chunai')?.label).toBe('纯爱');
  });
});
