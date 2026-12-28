import { describe, expect, it } from 'vitest';
import { createBoundedRegexRunner, REGEX_TURN_BUDGET_MS } from './regex-runner.js';

describe('作者正则的执行器', () => {
  it('正常替换与普通 JS 一致，支持分组引用', () => {
    const regex = createBoundedRegexRunner();
    expect(
      regex.replace(
        { pattern: '<b>(.*?)</b>', flags: 'g', replacement: '[$1]' },
        '<b>甲</b>乙<b>丙</b>'
      )
    ).toBe('[甲]乙[丙]');
    expect(regex.test('灯.', 'i', '看见灯塔')).toBe(true);
    expect(regex.skipped).toEqual({ invalid: 0, timeout: 0 });
  });

  it('写错的表达式跳过并保留原文', () => {
    const regex = createBoundedRegexRunner();
    expect(regex.replace({ pattern: '(未闭合', flags: 'g', replacement: 'x' }, '原文')).toBe(
      '原文'
    );
    expect(regex.test('a', '不是标志', 'a')).toBe(false);
    expect(regex.skipped.invalid).toBe(2);
  });

  // CI 跑在 Node 22 上，与生产一致：这条就是「会卡死的写法能被中断」的依据
  it('会卡死的写法到点中断，每轮总时长有上限，之后照常返回原文', () => {
    const regex = createBoundedRegexRunner();
    const text = `${'a'.repeat(40)}b`;
    const startedAt = performance.now();
    for (let i = 0; i < 20; i += 1)
      expect(regex.replace({ pattern: '(a+)+$', flags: 'g', replacement: 'x' }, text)).toBe(text);
    expect(performance.now() - startedAt).toBeLessThan(REGEX_TURN_BUDGET_MS * 5);
    expect(regex.skipped.timeout).toBe(20);
  });

  it('替换结果过长时跳过，不撑爆内存', () => {
    const regex = createBoundedRegexRunner();
    const text = '字'.repeat(100_000);
    expect(
      regex.replace({ pattern: '字', flags: 'g', replacement: '长'.repeat(1_000) }, text)
    ).toBe(text);
    expect(regex.skipped.invalid).toBe(1);
  });

  it('拿不到宿主环境，也不会在两轮之间留下东西', () => {
    const regex = createBoundedRegexRunner();
    expect(regex.replace({ pattern: 'x', flags: 'g', replacement: '$&$&' }, 'x')).toBe('xx');
    expect(createBoundedRegexRunner().test('process|require', '', typeof process)).toBe(false);
  });
});
