import { describe, expect, it } from 'vitest';
import { ofCardKind, readCardKind, rememberCardKind } from './card-kind';

const world = { card_format: 'advanced' as const };
const text = {};

describe('创作页看哪一种卡', () => {
  it('没选过时看角色，只有大世界卡的人直接看大世界', () => {
    expect(readCardKind('created', null, [])).toBe('characters');
    expect(readCardKind('created', null, [world, text])).toBe('characters');
    expect(readCardKind('created', null, [world, world])).toBe('world');
  });

  it('地址里写明的优先，其次是上次看的，两栏互不影响', () => {
    rememberCardKind('created', 'world');
    expect(readCardKind('created', null, [text])).toBe('world');
    expect(readCardKind('created', 'characters', [world])).toBe('characters');
    expect(readCardKind('favorites', null, [text])).toBe('characters');
    expect(readCardKind('created', 'mods', [text])).toBe('world');
  });

  it('两种卡各归各的，不重不漏', () => {
    const cards = [world, text, world];
    expect(cards.filter(ofCardKind('world'))).toHaveLength(2);
    expect(cards.filter(ofCardKind('characters'))).toEqual([text]);
  });
});
