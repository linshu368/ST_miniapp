import { describe, expect, it } from 'vitest';
import { findHits } from './find-in-message';
import { hasVisibleContent } from './plain-text';

describe('搜索这段对话', () => {
  it('按玩家看得见的字数，标签、样式和加粗记号不算', () => {
    const messages = [
      { id: 'a', content: '<style>.灯塔{}</style><p title="灯塔">**灯**塔</p>，又见灯塔' },
      { id: 'b', content: 'Lighthouse' },
    ];
    expect(findHits(messages, '灯塔')).toEqual([
      { messageId: 'a', nth: 0 },
      { messageId: 'a', nth: 1 },
    ]);
    expect(findHits(messages, ' lightHOUSE ')).toHaveLength(1);
    expect(findHits(messages, ' ')).toEqual([]);
  });
});

describe('有没有写出看得见的东西', () => {
  it('只有外壳、样式或写到一半的标签时都不算', () => {
    for (const shell of ['', '<ai>\n<details open>', '<style>.a{color:red', '<div><p class="x'])
      expect(hasVisibleContent(shell)).toBe(false);
    for (const written of ['<ai><summary>当前', 'a < b', '<img src="x">'])
      expect(hasVisibleContent(written)).toBe(true);
  });
});
