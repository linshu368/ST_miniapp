import { describe, expect, it } from 'vitest';
import {
  advancedScanDepth,
  applyAdvancedTextRules,
  assembleAdvancedPrompt,
  directRegexRunner,
  emptyAdvancedCardContent,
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
  flags: 'g',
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

  it('改写存储等还没支持的作用层先不执行', () => {
    const rules = [rule({ layer: 'storage', pattern: '甲', replacement: '乙' })];
    for (const surface of ['display', 'prompt'] as const)
      expect(
        applyAdvancedTextRules('甲', rules, { subject: 'ai', surface, regex: directRegexRunner })
      ).toBe('甲');
  });
});
