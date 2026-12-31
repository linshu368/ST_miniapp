import { describe, expect, it } from 'vitest';
import {
  advancedScanDepth,
  advancedRuleBroken,
  advancedRuleSteps,
  assembleAdvancedPrompt,
  directRegexRunner,
  emptyAdvancedCardContent,
  emptyAdvancedModelParams,
  resolveAdvancedModelParams,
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

  it('玩家给本对话加的提示词接在卡的同名内容后面，变量照样替换', () => {
    const { messages } = assemble(
      {
        title: '灯塔',
        system_prompt: '设定',
        output_format: '格式',
        pre_prompt: '前',
        post_prompt: '后',
      },
      { chat: { system_prompt: '{{char}}里', pre_prompt: '前2', post_prompt: '后2' } }
    );
    expect(messages).toEqual([
      { role: 'system', content: '设定\n格式\n灯塔里' },
      { role: 'user', content: '前\n前2\n你好\n后\n后2' },
    ]);
  });

  it('这段对话单独的世界书和卡的一起按优先级排，数字相同时在卡的后面', () => {
    const on = (content: string, insertionOrder: number) =>
      entry({ keys: ['你好'], content, insertionOrder });
    const { messages } = assemble(
      { world_book: [on('卡一百', 100), on('卡五', 5), on('卡十', 10)] },
      { chatWorldBook: [on('对话十', 10), on('对话一', 1), entry({ keys: ['没提到'] })] }
    );
    expect(messages[0]!.content).toBe('对话一\n卡五\n卡十\n对话十\n卡一百');
  });

  it('扫描深度只数要扫的那类消息，含本轮', () => {
    const turns = ['甲', '乙', '丙'].map((word) => ({
      user: `玩家${word}`,
      assistant: `回复${word}`,
    }));
    const hits = (triggerAreas: number[], scanDepth: number, key: string) =>
      assemble({ world_book: [entry({ keys: [key], triggerAreas, scanDepth })] }, { turns })
        .worldBookHits;
    expect(hits([3], 3, '玩家乙')).toBe(1);
    expect(hits([3], 3, '玩家甲')).toBe(0);
    expect(hits([4], 2, '回复乙')).toBe(1);
    expect(hits([4], 2, '回复甲')).toBe(0);
    expect(hits([3, 4], 3, '玩家丙')).toBe(1);
    expect(hits([3, 4], 3, '回复乙')).toBe(0);
  });

  it('世界书不扫玩家给本对话加的提示词，也不扫正在续写的回复；下一轮才扫得到', () => {
    const world_book = [
      entry({ keys: ['翡翠'], triggerAreas: [2], content: '乙' }),
      entry({ keys: ['琥珀'], triggerAreas: [4], content: '甲' }),
    ];
    const chat = { system_prompt: '翡翠', pre_prompt: '翡翠', post_prompt: '' };
    expect(assemble({ world_book }, { chat, continues: '琥珀' }).worldBookHits).toBe(0);
    const turns = [{ user: '你好', assistant: '琥珀' }];
    expect(assemble({ world_book, system_prompt: '翡翠' }, { turns }).worldBookHits).toBe(2);
  });

  it('继续剧情：前后置词之间放一段让对方接着写的话，历史里只留回复', () => {
    const story = (prompt: Parameters<typeof assemble>[0]) =>
      assemble(prompt, { userInput: '' }).messages.at(-1)!.content;
    expect(story({})).toContain('接着当前剧情');
    expect(story({ pre_prompt: '前', post_prompt: '后' })).toBe(`前\n${story({})}\n后`);
    const { messages } = assemble({}, { turns: [{ user: '', assistant: '她推开门' }] });
    expect(messages.map(({ role }) => role)).toEqual(['assistant', 'user']);
  });

  it('续写：原来那一轮照旧，后面接已写的回复和一条不带前后置词的要求', () => {
    const { messages } = assemble(
      { pre_prompt: '前', post_prompt: '后' },
      { continues: '她推开门' }
    );
    expect(messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'user']);
    expect(messages[0]!.content).toBe('前\n你好\n后');
    expect(messages[1]!.content).toBe('她推开门');
    expect(messages[2]!.content).not.toMatch(/前|后/);
  });

  it('模型参数：本对话先于全局，全局先于作者，都没调就不传', () => {
    const params = emptyAdvancedModelParams();
    expect(resolveAdvancedModelParams(params, params, params)).toEqual({});
    expect(
      resolveAdvancedModelParams(
        { ...params, temperature: 0 },
        { ...params, temperature: 1, top_p: 0.5 },
        { ...params, top_p: 0.9, presence_penalty: -1 }
      )
    ).toEqual({ temperature: 0, top_p: 0.5, presence_penalty: -1 });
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

  it('整篇正文包在容器里时写一段显示一段；面板仍等写完，卡里有文本规则时等整块', () => {
    const text =
      '<div class="story">\n第一段。\n\n第二段。\n<details><summary>面板</summary>行</details>\n</div>\n结尾';
    const shown = steps(text);
    expect(shown).toContain('<div class="story">\n第一段。\n');
    expect(shown.some((step) => step.includes('<details') && !step.includes('</details>'))).toBe(
      false
    );
    expect(shown.at(-1)).toBe(text);
    shown.reduce((previous, step) => {
      expect(step.startsWith(previous.trimEnd())).toBe(true);
      return step;
    }, '');
    expect(visibleStreamingReply(text.slice(0, 40), false)).toBe('');
  });

  it('整篇包在作者自造的标签里也写一段显示一段；中间的自造面板和思考草稿仍等写完', () => {
    const text =
      '<ai>\n<div class="main-text">\n第一段。\n\n<font color="#00008B">“话。”</font>第二段。\n</div>\n<status>\n一行\n</status>\n</ai>';
    const shown = steps(text);
    expect(shown).toContain('<ai>\n<div class="main-text">\n第一段。\n');
    expect(shown.some((step) => /<font/.test(step) && !/<\/font>/.test(step))).toBe(false);
    expect(shown.some((step) => /<status>/.test(step) && !/<\/status>/.test(step))).toBe(false);
    expect(shown.at(-1)).toBe(text);
    shown.reduce((previous, step) => {
      expect(step.startsWith(previous.trimEnd())).toBe(true);
      return step;
    }, '');
    expect(visibleStreamingReply('<!-- 草稿 --><ai>\n一段。\n')).toContain('一段');
    expect(visibleStreamingReply(text.slice(0, 40), false)).toBe('');
    expect(visibleStreamingReply('正文\n<status>\n一行\n')).toBe('正文\n');
    expect(visibleStreamingReply('<think>\n先想\n')).toBe('');
  });

  it('草稿注释从头到尾都不露出来，也不拆散紧跟着的面板', () => {
    const panel = '<div class="banner">\n<div class="time">傍晚</div>\n</div>';
    const text = `<!--<think>\n1. 先想。\n\n<div>再想 a < b。\n</think>\n-->${panel}\n\n正文。`;
    for (const step of steps(text))
      expect(JSON.stringify(splitAdvancedReply(step))).not.toMatch(/想|--/);
    expect(splitAdvancedReply(text)).toEqual([
      { kind: 'html', source: panel },
      { kind: 'text', source: '正文。' },
    ]);
    expect(splitAdvancedReply('<!-- 只写了草稿就断了\n\n第二段')).toEqual([]);
    const code = '```html\n<!-- 照常显示 -->\n```';
    expect(splitAdvancedReply(code)).toEqual([{ kind: 'text', source: code }]);
    expect(splitAdvancedReply('符号 `<!--` 是注释')).toHaveLength(1);
  });

  it('漏写结束标签、引号没配对都能切完，长文本不会变慢', () => {
    const startedAt = performance.now();
    expect(splitAdvancedReply('<div>'.repeat(3_000)).length).toBe(1);
    splitAdvancedReply(`<div a="${"'".repeat(20_000)}`);
    visibleStreamingReply('<b>粗</b>正文'.repeat(4_000));
    expect(performance.now() - startedAt).toBeLessThan(500);
  });
});
