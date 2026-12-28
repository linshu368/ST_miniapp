import { describe, expect, it } from 'vitest';
import { exportWorldBook, parseWorldBook } from './world-book-json';
import { newWorldBookEntry } from './world-book-trigger';

describe('世界书 JSON', () => {
  it('导出再导入，常驻、副关键词、多个触发区域和插入位置、分组都还在', () => {
    const groups = [{ id: 'g1', name: '地点', color: '#5B8DEF' }];
    const entries = [
      {
        ...newWorldBookEntry('灯室'),
        content: '内容\n第二行',
        constant: true,
        secondaryKeys: ['夜'],
        triggerAreas: [2, 4],
        insertionPositions: [1, 3],
        probability: 40,
        categoryId: 'g1',
      },
      { ...newWorldBookEntry('礁洞'), keys: ['礁洞', '退潮'], logic: 1, enabled: false },
    ];
    expect(parseWorldBook(exportWorldBook('雾港', entries, groups))).toEqual({ entries, groups });
  });

  it('春水的导出：单个位置、触发区域按名字换算', () => {
    const { entries } = parseWorldBook(
      JSON.stringify({
        format: 'worldbook',
        version: 1,
        categories: [],
        entries: [
          {
            entryName: '灯',
            keywords: ['灯塔'],
            content: 'x',
            enabled: true,
            position: 'post_prompt',
            triggerArea: 'assistant',
            matchLogic: 'or',
            priority: 0,
            scanDepth: 0,
            triggerProbability: 1,
            triggerExpression: 'NOT (雨伞)',
          },
        ],
      })
    );
    expect(entries[0]).toMatchObject({
      name: '灯',
      keys: ['灯塔'],
      triggerAreas: [4],
      insertionPositions: [3],
      insertionOrder: 0,
      scanDepth: 0,
      probability: 1,
      triggerExpression: 'NOT (雨伞)',
    });
  });

  it('不是世界书文件时明确拒绝', () => {
    expect(() => parseWorldBook('{"entries":[')).toThrow('不完整');
    expect(() => parseWorldBook('{"braindance":{}}')).toThrow('没认出');
  });
});
