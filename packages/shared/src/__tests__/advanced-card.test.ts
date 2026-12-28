import { describe, expect, it } from 'vitest';
import {
  advancedScanDepth,
  advancedRuleBroken,
  advancedRuleSteps,
  assembleAdvancedPrompt,
  directRegexRunner,
  emptyAdvancedCardContent,
  runAdvancedRules,
  splitAdvancedReply,
  visibleStreamingReply,
  type AdvancedAssembleInput,
  type AdvancedTextRule,
  type AdvancedWorldBookEntry,
} from '../index';

const entry = (over: Partial<AdvancedWorldBookEntry>): AdvancedWorldBookEntry => ({
  name: '',
  content: '',
  enabled: true,
  constant: false,
  keys: [],
  secondaryKeys: [],
  logic: 0,
  useRegex: false,
  triggerExpression: '',
  triggerAreas: [1],
  scanDepth: 0,
  probability: 100,
  insertionOrder: 0,
  insertionPositions: [1],
  ...over,
});
const rule = (over: Partial<AdvancedTextRule>): AdvancedTextRule => ({
  id: 'r',
  name: '',
  enabled: true,
  kind: 'replace',
  target: ['ai'],
  layer: 'display',
  pattern: '',
  replacement: '',
  dialect: '',
  flags: '',
  first_only: false,
  ...over,
});
function assemble(
  prompt: Partial<AdvancedAssembleInput['prompt']>,
  rest: Partial<AdvancedAssembleInput> = {}
) {
  return assembleAdvancedPrompt({
    prompt: { ...emptyAdvancedCardContent().prompt, title: '雾港', ...prompt },
    turns: [],
    userInput: '你好',
    historyRounds: 3,
    now: new Date('2026-12-28T15:07:00+08:00'),
    regex: directRegexRunner,
    ...rest,
  });
}

describe('高级卡提示词拼装', () => {
  it('没有任何设定时只发玩家的话', () => {
    expect(assemble({}).messages).toEqual([{ role: 'user', content: '你好' }]);
  });

  it('超过总长时从最早的历史去掉，系统段和本轮输入不动', () => {
    const turns = ['一', '二', '三'].map((n) => ({ user: n.repeat(10), assistant: n.repeat(10) }));
    const { messages, droppedRounds } = assemble(
      { system_prompt: '设定'.repeat(10) },
      { turns, maxChars: 65 }
    );
    expect(droppedRounds).toBe(1);
    expect(messages.map(({ content }) => content[0])).toEqual(['设', '二', '二', '三', '三', '你']);
  });

  it('写错的触发表达式只让这一条不触发', () => {
    const world_book = ['AND 你好', '(你好', '你好 OR', '你好'].map((triggerExpression) =>
      entry({ triggerExpression, content: triggerExpression })
    );
    expect(assemble({ world_book }).messages[0]).toEqual({ role: 'system', content: '你好' });
  });

  it('作品名里的 $ 不会被当成替换符号', () => {
    const { messages } = assemble({ title: 'A$&B', system_prompt: '{{char}}' });
    expect(messages[0]!.content).toBe('A$&B');
  });

  it('按条目需要的深度备旧消息，常驻和停用的不算', () => {
    expect(advancedScanDepth([entry({ constant: true }), entry({ enabled: false })])).toBe(0);
    expect(advancedScanDepth([entry({ keys: ['a'], scanDepth: 6 })])).toBe(6);
    expect(advancedScanDepth([entry({ keys: ['a'] })])).toBe(200);
  });
});

describe('文本规则', () => {
  const run = (
    text: string,
    rules: AdvancedTextRule[],
    surface: 'persist' | 'display' | 'prompt' = 'display'
  ) => runAdvancedRules(text, advancedRuleSteps(rules, 'ai', surface), directRegexRunner);

  it('不认识的作用层不执行', () => {
    const rules = [rule({ layer: 'storage', pattern: '甲', replacement: '乙' })];
    for (const surface of ['persist', 'display', 'prompt'] as const)
      expect(run('甲', rules, surface)).toBe('甲');
  });

  it('默认写法全部替换，勾了只替换第一处才换一处；js 写法看有没有 g', () => {
    const text = 'aa';
    const swap = { pattern: 'a', replacement: 'b' };
    expect(run(text, [rule(swap)])).toBe('bb');
    expect(run(text, [rule({ ...swap, first_only: true })])).toBe('ba');
    expect(run(text, [rule({ ...swap, dialect: 'js' })])).toBe('ba');
    expect(run(text, [rule({ ...swap, dialect: 'js', flags: 'g' })])).toBe('bb');
  });

  it('普通写法先于 js 写法执行，与列表顺序无关', () => {
    const rules = [
      rule({ dialect: 'js', flags: 'g', pattern: '乙', replacement: '丙' }),
      rule({ pattern: '甲', replacement: '乙' }),
    ];
    expect(run('甲', rules)).toBe('丙');
  });

  it('改写存储影响之后每一轮发给模型的历史和世界书扫描', () => {
    const { messages } = assemble(
      {
        text_rules: [rule({ layer: 'persist', pattern: '旧词', replacement: '新词' })],
        world_book: [entry({ keys: ['新词'], content: '命中' })],
      },
      { turns: [{ user: '旧词', assistant: '旧词' }] }
    );
    expect(messages.map(({ content }) => content)).toEqual(['命中', '旧词', '新词', '你好']);
  });

  it('映射规则只隐藏显示，不改发给模型的', () => {
    const map = { event_type: 'say', scope: 'line', hide_match: true };
    const rules = [rule({ kind: 'map', layer: '', pattern: '^@.*$', map })];
    expect(run('一\n@二\n三', rules)).toBe('一\n\n三');
    expect(run('一\n@二\n三', rules, 'prompt')).toBe('一\n@二\n三');
  });

  it('写错的表达式能提示出来，执行时原样保留', () => {
    const broken = rule({ pattern: '(甲' });
    expect(advancedRuleBroken(broken)).toBe(true);
    expect(advancedRuleBroken(rule({ pattern: '(?i)甲{' }))).toBe(false);
    expect(run('甲', [broken])).toBe('甲');
  });
});

describe('边写边显示', () => {
  const steps = (text: string) =>
    [...text].map((_, index) => visibleStreamingReply(text.slice(0, index + 1)));

  it('标签没闭合时停在它前面，闭合后整块出现，之后不再倒退', () => {
    const panel = '<details open><summary>面板</summary><div>行</div></details>';
    const shown = steps(`正文。\n\n${panel}\n\n后面 3 < 5 一句。`);
    expect(new Set(shown.filter((text) => text.includes('<') && !text.includes(panel)))).toEqual(
      new Set()
    );
    shown.reduce((previous, text) => {
      expect(text.startsWith(previous.trimEnd())).toBe(true);
      return text;
    }, '');
    expect(shown.at(-1)).toBe(`正文。\n\n${panel}\n\n后面 3 < 5 一句。`);
  });

  it('完整网页写完之前只显示前面的正文', () => {
    const shown = steps('正文。\n\n<!DOCTYPE html><html><body><p>块</p></body></html>');
    expect(shown.at(-1)).toBe('正文。\n\n');
    expect(shown.some((text) => text.includes('<'))).toBe(false);
  });

  it('代码块里的标签照常显示，不会把后面的正文藏住', () => {
    const text = '```html\n<div>没闭合\n```\n后面';
    expect(visibleStreamingReply(text)).toBe(text);
  });

  it('漏写结束标签、引号没配对都能切完，长文本不会变慢', () => {
    const startedAt = performance.now();
    expect(splitAdvancedReply('<div>'.repeat(3_000)).length).toBe(1);
    splitAdvancedReply(`<div a="${"'".repeat(20_000)}`);
    visibleStreamingReply('<b>粗</b>正文'.repeat(4_000));
    expect(performance.now() - startedAt).toBeLessThan(500);
  });
});
