import { matchAdvancedWorldBook, type AdvancedWorldBookEntry } from '@miniapp/shared';
import { describe, expect, it } from 'vitest';
import { excludeBroken, newWorldBookEntry, readTrigger, writeTrigger } from './world-book-trigger';

const entry = (patch: Partial<AdvancedWorldBookEntry>): AdvancedWorldBookEntry => ({
  ...newWorldBookEntry('条目'),
  ...patch,
});
const read = (triggerExpression: string) => readTrigger(entry({ triggerExpression }));
const hits = (value: AdvancedWorldBookEntry, content: string) =>
  matchAdvancedWorldBook([value], {
    messages: [{ role: 'user', content }],
    systemText: '',
    beforeText: '',
    random: () => 0,
    regex: {
      test: (pattern, flags, text) => new RegExp(pattern, flags).test(text),
      replace: (_pattern, _flags, text) => text,
    },
  }).length > 0;

describe('春水存下来的表达式还原成触发词、与或、排除词', () => {
  it.each([
    ['灯塔', ['灯塔'], false, []],
    ['灯塔 OR 雨伞', ['灯塔', '雨伞'], false, []],
    ['灯塔 AND 雨伞', ['灯塔', '雨伞'], true, []],
    ['NOT (雨伞)', [], false, ['雨伞']],
    ['灯塔 AND NOT (甲)', ['灯塔'], false, ['甲']],
    ['(灯塔 OR 雨伞) AND NOT (甲 OR 乙)', ['灯塔', '雨伞'], false, ['甲', '乙']],
    ['(灯塔 AND 雨伞) AND NOT (甲 OR 乙)', ['灯塔', '雨伞'], true, ['甲', '乙']],
  ])('%s', (text, keys, all, exclude) => {
    expect(read(text)).toEqual({ keys, all, exclude, expression: null });
  });

  it.each(['(灯塔 OR 雨伞) AND 甲', '灯塔 OR 雨伞 AND 甲', 'NOT (甲) OR 乙', '((灯塔))'])(
    '拆不了的 %s 原样给作者改',
    (text) => expect(read(text).expression).toBe(text)
  );
});

describe('改完存回去', () => {
  it('没有排除词存成关键词，正则和带括号的词都能用', () => {
    const next = writeTrigger(entry({ triggerExpression: '灯塔' }), {
      keys: ['/编号\\d{3}/', ' 灯塔(旧) '],
      all: false,
      exclude: [],
    });
    expect(next).toMatchObject({
      keys: ['/编号\\d{3}/', '灯塔(旧)'],
      logic: 2,
      useRegex: true,
      triggerExpression: '',
    });
    expect([hits(next, '编号123'), hits(next, '灯塔(旧)'), hits(next, '灯塔')]).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('有排除词存成表达式，读回来还是同样三项，触发结果也对', () => {
    const trigger = { keys: ['灯塔', '雨伞'], all: true, exclude: ['甲', '乙'] };
    const next = writeTrigger(entry({}), trigger);
    expect(readTrigger(next)).toEqual({ ...trigger, expression: null });
    expect([hits(next, '灯塔雨伞'), hits(next, '灯塔雨伞甲'), hits(next, '灯塔')]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('加排除词时副关键词的限制还在', () => {
    const next = writeTrigger(entry({ secondaryKeys: ['夜'] }), {
      keys: ['灯塔'],
      all: false,
      exclude: ['甲'],
    });
    expect([hits(next, '灯塔夜'), hits(next, '灯塔'), hits(next, '灯塔夜甲')]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('写不进表达式的词能提前发现', () => {
    const base = { all: false, expression: null };
    expect(excludeBroken({ ...base, keys: ['灯塔(旧)'], exclude: ['甲'] })).toBe(true);
    expect(excludeBroken({ ...base, keys: ['灯塔(旧)'], exclude: [] })).toBe(false);
    expect(excludeBroken({ ...base, keys: ['ORANGE'], exclude: ['ANDY'] })).toBe(false);
  });
});
