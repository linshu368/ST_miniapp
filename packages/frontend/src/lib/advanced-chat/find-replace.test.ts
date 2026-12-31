import { expect, it } from 'vitest';
import { countText, isValidRegex, replaceText } from './find-replace';

it('按字面找、按字面换，替换文字里的 $& 原样写入', () => {
  expect(countText('雾 雾 雾', '雾')).toBe(3);
  expect(countText('雾', '')).toBe(0);
  expect(replaceText('a.b.c', '.', '$&', false)).toBe('a$&b.c');
  expect(replaceText('a.b.c', '.', '$&', true)).toBe('a$&b$&c');
  expect([isValidRegex('(\\d+)'), isValidRegex('(')]).toEqual([true, false]);
});
