import { describe, expect, it } from 'vitest';
import {
  AdvancedCardContentSchema,
  assembleAdvancedPrompt,
  CARD_MOD_COVERAGE,
  CARD_MOD_LIMITS,
  CardModContentSchema,
  cardModFacts,
  cardModPromptLayer,
  cardModPublishProblem,
  directRegexRunner,
  emptyAdvancedCardContent,
  emptyCardModChoices,
  emptyCardModContent,
  emptyCardModPromptLayer,
  resolveCardMods,
  type AdvancedAssembleInput,
  type AdvancedTextRule,
  type AdvancedWorldBookEntry,
  type CardModChoices,
  type CardModContent,
  type CardModScope,
} from '../index';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';

const entry = (content: string, insertionOrder = 0): AdvancedWorldBookEntry => ({
  name: '',
  content,
  enabled: true,
  constant: true,
  keys: [],
  secondaryKeys: [],
  logic: 0,
  useRegex: false,
  triggerExpression: '',
  triggerAreas: [1],
  scanDepth: 0,
  probability: 100,
  insertionOrder,
  insertionPositions: [1],
});
const rule = (pattern: string, replacement: string, layer = 'prompt'): AdvancedTextRule => ({
  id: pattern,
  name: '',
  enabled: true,
  kind: 'replace',
  target: ['ai'],
  layer,
  pattern,
  replacement,
  dialect: '',
  flags: '',
  first_only: false,
});
const content = (
  prompt: Partial<CardModContent['prompt']>,
  display: Partial<CardModContent['display']> = {}
): CardModContent => {
  const empty = emptyCardModContent();
  return {
    ...empty,
    prompt: { ...empty.prompt, ...prompt },
    display: { ...empty.display, ...display },
  };
};
const enabled = (id: string, scope: CardModScope, body: CardModContent) => ({
  id,
  scope,
  body,
  facts: cardModFacts(body),
});
const choose = (choices: Partial<CardModChoices>): CardModChoices => ({
  ...emptyCardModChoices(),
  ...choices,
});
const ids = (list: Array<{ id: string }>) => list.map(({ id }) => id);

describe('MOD 的内容格式跟着卡走', () => {
  it('卡的每个字段都写明了 MOD 带不带', () => {
    const { info, prompt, display } = AdvancedCardContentSchema.shape;
    for (const [part, shape] of Object.entries({ info, prompt, display }))
      expect(Object.keys(CARD_MOD_COVERAGE[part as keyof typeof CARD_MOD_COVERAGE]).sort()).toEqual(
        Object.keys(shape.shape).sort()
      );
  });

  it('空的 MOD 合规；卡独有的字段进不来，标签比卡限得紧', () => {
    const empty = emptyCardModContent();
    expect(CardModContentSchema.safeParse(empty).success).toBe(true);
    const wide = { ...empty, prompt: { ...empty.prompt, jailbreak_prompt: '' } };
    expect(CardModContentSchema.safeParse(wide).success).toBe(false);
    const tags = Array.from({ length: CARD_MOD_LIMITS.tags + 1 }, (_, index) => `${index}`);
    expect(
      CardModContentSchema.safeParse({ ...empty, info: { ...empty.info, tags } }).success
    ).toBe(false);
  });

  it('字数只算发给模型的；差什么能说清楚', () => {
    const named = (body: CardModContent): CardModContent => ({
      ...body,
      info: { ...body.info, title: '海雾' },
    });
    const long = 'a'.repeat(CARD_MOD_LIMITS.chars);
    expect(cardModPublishProblem(content({ pre_prompt: '一' }))).toBe('名称');
    expect(cardModPublishProblem(named(content({})))).toBe('内容');
    expect(cardModPublishProblem(named(content({ system_prompt: long })))).toBeNull();
    expect(
      cardModPublishProblem(named(content({ system_prompt: long, world_book: [entry('一')] })))
    ).toBe('字数');
    expect(
      cardModPublishProblem(named(content({ text_rules: [rule('a', long)] }, { custom_css: long })))
    ).toBeNull();
  });
});

describe('每一项用谁的', () => {
  const css = (name: string) => content({ system_prompt: name }, { custom_css: `.${name}{}` });
  // 按启用先后：全局的最早，本对话的最晚
  const mods = [
    enabled(A, 'global', css('a')),
    enabled(B, 'character', css('b')),
    enabled(C, 'session', css('c')),
  ];

  it('只能用一个的默认取最先启用的，能改选、能不用；选的那个停用了就回到默认', () => {
    const used = (choices: Partial<CardModChoices>, list = mods) =>
      ids(resolveCardMods(list, choose(choices), 'custom_css').used);
    expect(used({})).toEqual([A]);
    expect(used({ pick: { custom_css: C } })).toEqual([C]);
    expect(used({ pick: { custom_css: 'none' } })).toEqual([]);
    expect(used({ pick: { custom_css: C } }, mods.slice(0, 2))).toEqual([A]);
  });

  it('可以都用的按 本对话 → 本作品 → 全局，能去掉、能自己排，新启用的接在后面', () => {
    const result = (choices: Partial<CardModChoices>) =>
      resolveCardMods(mods, choose(choices), 'system_prompt');
    expect(ids(result({}).used)).toEqual([C, B, A]);
    const skipped = result({ skip: { system_prompt: [B] } });
    expect(ids(skipped.sources)).toEqual([C, B, A]);
    expect(ids(skipped.used)).toEqual([C, A]);
    expect(ids(result({ order: { system_prompt: [A, C] } }).used)).toEqual([A, C, B]);
    // 别的项不受影响
    expect(
      ids(resolveCardMods(mods, choose({ skip: { pre_prompt: [B] } }), 'system_prompt').used)
    ).toHaveLength(3);
  });

  it('没有这一项内容的不出现', () => {
    expect(resolveCardMods(mods, emptyCardModChoices(), 'world_book').sources).toEqual([]);
  });
});

describe('MOD 叠在卡上', () => {
  const run = (rest: Partial<AdvancedAssembleInput>) =>
    assembleAdvancedPrompt({
      prompt: {
        ...emptyAdvancedCardContent().prompt,
        title: '雾港',
        system_prompt: '卡系统',
        pre_prompt: '卡前置',
        post_prompt: '卡后置',
        world_book: [entry('卡书')],
        text_rules: [rule('甲', '乙')],
      },
      turns: [{ user: '早', assistant: '甲' }],
      userInput: '你好',
      historyRounds: 3,
      chat: { system_prompt: '对话系统', pre_prompt: '对话前置', post_prompt: '对话后置' },
      chatWorldBook: [entry('对话书')],
      storyMemory: '摘要',
      now: new Date('2026-12-31T15:00:00+08:00'),
      regex: directRegexRunner,
      ...rest,
    }).messages.map(({ content: text }) => text);

  it('没开 MOD 时逐字不变', () => {
    expect(run({ mods: emptyCardModPromptLayer() })).toEqual(run({}));
  });

  it('同名内容排在卡和本对话之间，世界书数字相同时也是；规则在卡的后面执行', () => {
    const body = content({
      system_prompt: '《{{char}}》MOD系统',
      pre_prompt: 'MOD前置',
      post_prompt: 'MOD后置',
      world_book: [entry('MOD书'), entry('MOD先', -1)],
      text_rules: [rule('乙', '丙')],
    });
    const mods = cardModPromptLayer(
      [enabled(A, 'session', body)],
      emptyCardModChoices(),
      (mod) => mod.body.prompt
    );
    const [system, , reply, turn] = run({ mods });
    expect(system).toBe(
      ['卡系统', '《雾港》MOD系统', '对话系统', '摘要', 'MOD先', '卡书', 'MOD书', '对话书'].join(
        '\n'
      )
    );
    expect(reply).toBe('丙');
    expect(turn).toBe(
      ['卡前置', 'MOD前置', '对话前置', '你好', '卡后置', 'MOD后置', '对话后置'].join('\n')
    );
  });

  it('去掉的那一项不发，其余照发；内容拿不到的跳过', () => {
    const body = content({ system_prompt: '系统', post_prompt: '后置' });
    const list = [enabled(A, 'global', body), enabled(B, 'global', body)];
    const layer = cardModPromptLayer(list, choose({ skip: { system_prompt: [A] } }), (mod) =>
      mod.id === A ? mod.body.prompt : undefined
    );
    expect(layer.system_prompt).toEqual([]);
    expect(layer.post_prompt).toEqual(['后置']);
    expect(layer.model_params).toBeNull();
  });
});
