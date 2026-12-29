import { describe, expect, it } from 'vitest';
import { directRegexRunner, matchAdvancedWorldBook, type AdvancedWorldBookEntry } from '../index';

const entry = (over: Partial<AdvancedWorldBookEntry>): AdvancedWorldBookEntry => ({
  name: '',
  content: '',
  enabled: true,
  constant: false,
  keys: [],
  secondaryKeys: [],
  logic: 2,
  useRegex: false,
  triggerExpression: '',
  triggerAreas: [3],
  scanDepth: 1,
  probability: 100,
  insertionOrder: 0,
  insertionPositions: [1],
  ...over,
});
const hits = (over: Partial<AdvancedWorldBookEntry>, content = '灯火塔 abc。') =>
  matchAdvancedWorldBook([entry(over)], {
    messages: [{ role: 'user', content }],
    systemText: '',
    beforeText: '',
    regex: directRegexRunner,
    random: () => 0,
  }).length === 1;

/** 每一条都在春水的真实对话里测过，玩家说的是「灯火塔 abc。」 */
describe('世界书触发词的写法（春水实测）', () => {
  it.each([
    [
      '带斜杠的是正则，不分大小写',
      ['/灯.塔/', '/ABC/', '/ABC/i', '/^灯火塔/', '/a\\sb|塔\\sa/', '/.+/'],
      true,
    ],
    [
      '不带斜杠但有 | 的也是正则',
      ['灯火塔|雨伞', '(ABC|XYZ)', '(灯塔|灯.塔)', '灯.塔|雨伞', '(?i)(ABC|XYZ)', '(?:.|\\n)+'],
      true,
    ],
    ['其余按普通文字找', ['灯火塔', 'ABC', '。'], true],
    [
      '普通文字里的符号不当正则',
      ['灯.塔', '灯.{1,3}塔', '^灯火塔', '[灯火]{2}塔', '(灯火塔)', '(?s).*', '.+', '/灯火塔'],
      false,
    ],
    ['空内容也能匹配上的、写错的都不算', ['/.*/', '/(?s).*/', '(雨伞|)', '(灯火塔|C++)'], false],
    ['没出现的', ['雨伞', '/^灯火塔$/', '/^abc/', ' '], false],
  ])('%s', (_name, words, expected) => {
    expect(words.filter((word) => hits({ keys: [word] }) !== expected)).toEqual([]);
  });

  it('条目勾了「正则」时整个词都按正则，空内容能匹配的也算', () => {
    for (const word of ['灯.塔', '^灯火塔', '/灯.塔/', 'ABC', '(?s).*'])
      expect(hits({ useRegex: true, keys: [word] })).toBe(true);
    expect(hits({ useRegex: true, keys: ['雨伞'] })).toBe(false);
  });

  it('「与」和副关键词里也能用正则', () => {
    expect(hits({ logic: 1, keys: ['/灯.塔/', '/a.c/'] })).toBe(true);
    expect(hits({ logic: 1, keys: ['/灯.塔/', '雨伞'] })).toBe(false);
    expect(hits({ keys: ['灯火塔'], secondaryKeys: ['/a.c/'] })).toBe(true);
    expect(hits({ keys: ['灯火塔'], secondaryKeys: ['/x.c/'] })).toBe(false);
  });

  it.each([
    ['/灯.塔/', true],
    ['/灯.塔/ OR 雨伞', true],
    ['/灯.塔/ AND 雨伞', false],
    ['/(灯.塔|雨伞)/', true],
    ['(灯火塔|雨伞)', true],
    ['灯火塔|雨伞', true],
    ['(?:灯.塔|雨伞)', false],
    ['/(灯.塔|雨伞)/ AND NOT (/a.c/)', false],
    ['/(灯.塔|雨伞)/ AND NOT (/x.c/)', true],
    ['灯.塔', false],
    ['ABC', true],
    ['/ABC/', true],
    ['雨伞', false],
    ['/灯.塔/ AND /塔 a/', true],
    ['"灯火塔"', true],
  ])('表达式 %s', (triggerExpression, expected) => {
    expect(hits({ triggerExpression })).toBe(expected);
  });

  it('先看固定的词在不在，只省时间，不改变结果', () => {
    const patterns = [
      '(?:灯火塔|雨伞)',
      '(灯.{0,3}塔|雨伞)',
      '灯.塔|雨伞',
      '(?:雨伞|灯.*塔)',
      '(?:ABC|雨伞)',
      '(?:灯.?火|雨伞)',
      '(?:雨伞|灯火+塔)',
      '(?:雨伞|(?:灯|塔)火)',
      '(?:雨伞|x|)',
      '(?:.|雨伞)',
      '雨伞|海边',
      '(?:海|雨).{0,9}伞',
    ];
    const text = '灯火塔 abc。';
    const direct = patterns.map(
      (pattern) => !new RegExp(pattern, 'iu').test('') && new RegExp(pattern, 'iu').test(text)
    );
    expect(patterns.map((keys) => hits({ keys: [keys] }, text))).toEqual(direct);
    let ran = 0;
    matchAdvancedWorldBook(
      ['(?:雨伞|海.{0,9}边)', '(?:灯.塔|雨伞)', '/(?:雨|伞)\\d/'].map((key) =>
        entry({ keys: [key] })
      ),
      {
        messages: [{ role: 'user', content: text }],
        systemText: '',
        beforeText: '',
        random: () => 0,
        regex: {
          ...directRegexRunner,
          testAll: (tests, value) => {
            ran += tests.length;
            return directRegexRunner.testAll(tests, value);
          },
        },
      }
    );
    expect(ran).toBe(2);
  });
});
