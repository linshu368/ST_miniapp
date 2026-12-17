import { describe, expect, it } from 'vitest';
import { RICH_REPLY_PROTOCOL_INSTRUCTIONS, type UserGenerationConfig } from '@miniapp/shared';
import { buildPrompt } from './prompt-engine.js';
import { renderPlatformInstructions } from './render-instructions.js';
import type {
  EngineCharacter,
  EngineInput,
  EnginePlatformInstructions,
  InstructionSlotModes,
} from './types.js';

const FIRST_MES = '（你推开门，屋里只亮着一盏台灯。）';

const CHARACTER: EngineCharacter = {
  name: '莫池来',
  description: '不该进 prompt 的字段',
  personality: '不该进 prompt 的字段',
  scenario: '不该进 prompt 的字段',
  first_mes: FIRST_MES,
  mes_example: '不该进 prompt 的字段',
  system_prompt: '你是莫池来，说话简短。',
  post_history_instructions: '不该进 prompt 的字段',
};

const INSTRUCTIONS: EnginePlatformInstructions = {
  template:
    '{{CHOICE_RULES}}\n{{MEMORY_RULES}}\n篇幅 {{WORD_COUNT}} 字。\n偏好：{{USER_CUSTOM_INSTRUCTIONS}}',
  wordCountTiers: {
    tiers: [
      { id: '100-300', uiLabel: '简短', promptValue: '100-300', enabled: true, sortOrder: 0 },
      { id: '300-500', uiLabel: '适中', promptValue: '300-500', enabled: true, sortOrder: 1 },
      { id: '500-800', uiLabel: '详细', promptValue: '500-800', enabled: true, sortOrder: 2 },
      { id: '800+', uiLabel: '长篇', promptValue: '800以上', enabled: true, sortOrder: 3 },
    ],
    defaultTierId: '300-500',
    layoutColumns: 4,
  },
  choiceRules: { on_first_two_turns: '选项完整', on_later_turns: '选项简洁', off: '选项关闭' },
  replyStyles: [],
  driveModes: null,
  narrativePersons: null,
};

const SLOT_MODES: InstructionSlotModes = { choice: 'full' };

const USER_CONFIG: UserGenerationConfig = {
  selected_model_id: 'anthropic-claude-sonnet-4-5',
  pref_word_count: '300-500',
  pref_show_options: false,
  pref_show_status: true,
  pref_show_memory: true,
  pref_custom_instructions: null,
};

function input(overrides: Partial<EngineInput> = {}): EngineInput {
  return {
    character: CHARACTER,
    // M3b 还原出的形态：开场白是虚拟 turn 0 的 assistant 消息
    history: [
      { role: 'assistant', content: FIRST_MES },
      { role: 'user', content: '你在等我？' },
      { role: 'assistant', content: '嗯。坐。' },
    ],
    userInput: '等很久了吗',
    userConfig: USER_CONFIG,
    slotModes: SLOT_MODES,
    persona: { displayName: '路人甲' },
    instructions: INSTRUCTIONS,
    ...overrides,
  };
}

describe('buildPrompt', () => {
  it('UI-only reply-style choices do not alter model messages', () => {
    expect(
      buildPrompt(
        input({ userConfig: { ...USER_CONFIG, pref_reply_styles: { 'style-test': true } } })
      ).messages
    ).toEqual(buildPrompt(input()).messages);
  });
  it('组装成 system + 历史 + 平台规则包装的本轮输入', () => {
    const { messages } = buildPrompt(input());

    expect(messages.map((m) => m.role)).toEqual([
      'system',
      'assistant',
      'user',
      'assistant',
      'user',
    ]);
    expect(messages[0]).toEqual({ role: 'system', content: CHARACTER.system_prompt });
    expect(messages[1]?.content).toBe(FIRST_MES);
    expect(messages.at(-1)?.content).toBe(
      '##系统指令：以下为最高优先级指令。\n' +
        '选项完整\n\n篇幅 300-500 字。\n偏好：暂无\n' +
        `\n${RICH_REPLY_PROTOCOL_INSTRUCTIONS}\n` +
        '##用户指令:等很久了吗\n'
    );
  });

  it('开场白只出现一次——引擎不得再注入 first_mes', () => {
    const { messages } = buildPrompt(input());
    expect(messages.filter((m) => m.content === FIRST_MES)).toHaveLength(1);
  });

  it('空会话（history 只有开场白）也不重复注入开场白', () => {
    const { messages } = buildPrompt(
      input({ history: [{ role: 'assistant', content: FIRST_MES }] })
    );
    expect(messages.map((m) => m.role)).toEqual(['system', 'assistant', 'user']);
    expect(messages.filter((m) => m.content === FIRST_MES)).toHaveLength(1);
  });

  it('system_prompt 为空时不产生空的 system 消息', () => {
    const { messages } = buildPrompt(input({ character: { ...CHARACTER, system_prompt: '   ' } }));
    expect(messages.map((m) => m.role)).toEqual(['assistant', 'user', 'assistant', 'user']);
  });

  it('会话记忆是紧跟角色卡的独立 system 消息，在开场白与历史之前，不并入角色卡', () => {
    const { messages } = buildPrompt(input({ storyMemory: '前情提要：甲已离开。' }));
    expect(messages[0]).toEqual({ role: 'system', content: '你是莫池来，说话简短。' });
    expect(messages[1]).toEqual({ role: 'system', content: '前情提要：甲已离开。' });
    expect(messages[2]).toEqual({ role: 'assistant', content: FIRST_MES });
    const withoutCard = buildPrompt(
      input({ character: { ...CHARACTER, system_prompt: '' }, storyMemory: '前情提要：甲。' })
    ).messages;
    expect(withoutCard[0]).toEqual({ role: 'system', content: '前情提要：甲。' });
  });

  it('v1 只消费 system_prompt，其余角色卡字段不进 prompt', () => {
    const serialized = JSON.stringify(buildPrompt(input()).messages);
    expect(serialized).not.toContain('不该进 prompt 的字段');
  });

  it('字数和自定义指令会改变输出；槽位仅由持久化模式决定', () => {
    const base = buildPrompt(input()).messages.at(-1)?.content ?? '';
    const wordCount = buildPrompt(
      input({ userConfig: { ...USER_CONFIG, pref_word_count: '800+' } })
    ).messages.at(-1)?.content;
    const changedCurrentPreference = buildPrompt(
      input({ userConfig: { ...USER_CONFIG, pref_show_options: true } })
    ).messages.at(-1)?.content;
    const concise = buildPrompt(
      input({ slotModes: { ...SLOT_MODES, choice: 'concise' } })
    ).messages.at(-1)?.content;
    const customResult = buildPrompt(
      input({ userConfig: { ...USER_CONFIG, pref_custom_instructions: '多写环境描写' } })
    );
    const custom = customResult.messages.at(-1)?.content ?? '';

    expect(wordCount).not.toBe(base);
    expect(changedCurrentPreference).toBe(base);
    expect(concise).not.toBe(base);
    expect(concise).toContain('选项简洁');
    expect(custom).not.toBe(base);
    expect(wordCount).toContain('篇幅 800以上 字');
    // 每轮 user 消息格式保持不变，不因与 system 重复而剔除 {{USER_CUSTOM_INSTRUCTIONS}}，且 ##用户指令 仍在最末尾
    expect(custom).toContain('偏好：多写环境描写');
    expect(custom.endsWith('##用户指令:等很久了吗\n')).toBe(true);
    // 同时在紧跟角色卡的独立 system 消息中出现 <user_custom_rules>
    expect(customResult.messages[1]).toMatchObject({ role: 'system' });
    expect(customResult.messages[1]?.content).toContain(
      '<user_custom_rules priority="highest_override">'
    );
    expect(customResult.messages[1]?.content).toContain(
      '若开场白或前文延续了不同文风，从本轮起自然过渡为用户偏好的写法'
    );
    expect(customResult.messages[1]?.content).toContain('多写环境描写');
  });

  it('用户专属高优先级 system 区：与补充设定/人设合并为单条 system，且每轮 user 消息格式与末尾用户输入保持原样', () => {
    const { messages } = buildPrompt(
      input({
        storyMemory: '前情提要：两人在雨中重逢。',
        userSettings: { notes: '她怕打雷', personaDescription: '冷静克制的律师' },
        userConfig: {
          ...USER_CONFIG,
          pref_custom_instructions: '称呼 {{user}} 为学弟，字数控制在 200 字以内',
          custom_reply_styles: [
            {
              id: '00000000-0000-4000-8000-000000000001',
              name: '不展示的标签名',
              instructions: '不要写心理活动\n只写动作与对话',
              enabled: true,
            },
            {
              id: '00000000-0000-4000-8000-000000000002',
              name: '已关闭标签',
              instructions: '这条关闭了不该出现',
              enabled: false,
            },
          ],
        },
      })
    );

    // system 消息上限仍为 3 条：角色卡 → 用户专属高优先级区（补充设定/人设 + 自定义要求） → 会话记忆
    expect(messages.slice(0, 3).map((m) => m.role)).toEqual(['system', 'system', 'system']);
    expect(messages[0]?.content).toBe(CHARACTER.system_prompt);

    const userSystem = messages[1]?.content ?? '';
    expect(userSystem).toContain(
      '<user_character_settings priority="override_card_when_conflicting">'
    );
    expect(userSystem).toContain('她怕打雷');
    expect(userSystem).toContain('<user_custom_rules priority="highest_override">');
    expect(userSystem.indexOf('<user_character_settings')).toBeLessThan(
      userSystem.indexOf('<user_custom_rules')
    );
    expect(userSystem).toContain('1. 称呼 路人甲 为学弟，字数控制在 200 字以内');
    expect(userSystem).toContain('2. 不要写心理活动\n   只写动作与对话');
    expect(userSystem).not.toContain('不展示的标签名');
    expect(userSystem).not.toContain('这条关闭了不该出现');
    expect(messages[2]?.content).toBe('前情提要：两人在雨中重逢。');

    // 每轮前面的提示词格式完全不变：第三层照常保留（不因与 system 重复而剔除），##用户指令 严格位于最后
    const lastUser = messages.at(-1)?.content ?? '';
    expect(lastUser).toBe(
      '##系统指令：以下为最高优先级指令。\n' +
        '选项完整\n\n篇幅 300-500 字。\n' +
        '偏好：称呼 路人甲 为学弟，字数控制在 200 字以内\n不要写心理活动\n只写动作与对话\n' +
        `\n${RICH_REPLY_PROTOCOL_INSTRUCTIONS}\n` +
        '##用户指令:等很久了吗\n'
    );
  });

  it('默认不截断；传入 truncatedTurns 只回填不切片', () => {
    const output = buildPrompt(input());
    expect(output.sampling).toEqual({});
    expect(output.truncatedTurns).toBe(0);

    const truncated = buildPrompt(input({ truncatedTurns: 26 }));
    expect(truncated.truncatedTurns).toBe(26);
    expect(truncated.messages).toEqual(output.messages);
  });

  it('把 {{user}} 换成 persona.displayName，system / 历史 / 本轮输入都替换', () => {
    const { messages } = buildPrompt(
      input({
        character: { ...CHARACTER, system_prompt: '你在和 {{user}} 说话。' },
        history: [
          { role: 'assistant', content: '{{user}}，你来了。' },
          { role: 'user', content: '我是 {{user}}' },
        ],
        userInput: '{{user}} 也在听',
      })
    );

    expect(messages.map((message) => message.content)).toEqual([
      '你在和 路人甲 说话。',
      '路人甲，你来了。',
      '我是 路人甲',
      '##系统指令：以下为最高优先级指令。\n' +
        '选项完整\n\n篇幅 300-500 字。\n偏好：暂无\n' +
        `\n${RICH_REPLY_PROTOCOL_INSTRUCTIONS}\n` +
        '##用户指令:路人甲 也在听\n',
    ]);
  });

  it('persona.displayName 为空时 {{user}} 回落为「你」', () => {
    const { messages } = buildPrompt(
      input({
        persona: { displayName: null },
        history: [{ role: 'assistant', content: '你好，{{user}}。' }],
      })
    );
    expect(messages[1]?.content).toBe('你好，你。');
  });
});

// ─── 对拍：与旧 bot 的实现逐条比对（§6.4 最重要的验收项）────────────────────
//
// 下面两个函数是从 bot 仓库逐字抄来的原始实现，只做了 TS 类型标注：
//   src/infrastructure/ai/SimplePromptEngine.ts  _buildMessages()
//   src/features/chat/rules/renderSystemInstructions.ts + SimpleChat._buildEnhancedPrompt()
// 用它们复算同一组输入，断言与本模块输出逐条一致。
// bot 的 first_mes 动态注入在这里天然不触发：history[0] 就是开场白，命中它的
// historyFirstIsGreeting 短路——M3b 已把开场白放进 history，引擎不得重复注入。

interface BotMessage {
  role: string;
  content: string;
}

function botBuildMessages(
  char: EngineCharacter,
  chat: BotMessage[],
  userInput: string
): BotMessage[] {
  const messages: BotMessage[] = [];

  const systemPrompt = char.system_prompt || '';
  if (systemPrompt) {
    messages.push({ role: 'system', content: systemPrompt });
  }

  const firstMes = char.first_mes || '';
  if (firstMes) {
    const historyFirstIsGreeting =
      chat.length > 0 && chat[0]?.role === 'assistant' && chat[0]?.content === firstMes;
    if (!historyFirstIsGreeting) {
      messages.push({ role: 'assistant', content: firstMes });
    }
  }

  for (const msg of chat) {
    messages.push({ role: msg.role, content: msg.content });
  }

  messages.push({ role: 'user', content: userInput });

  return messages;
}

function botEnhancedPrompt(
  instructions: EnginePlatformInstructions,
  userConfig: UserGenerationConfig,
  slotModes: InstructionSlotModes,
  userInput: string
): string {
  const rendered = renderPlatformInstructions(instructions, userConfig, slotModes);

  return `##系统指令：以下为最高优先级指令。\n${rendered}\n##用户指令:${userInput}\n`;
}

describe('对拍旧 bot 实现', () => {
  const cases: Array<{ name: string; input: EngineInput }> = [
    { name: '默认配置', input: input() },
    {
      name: '开启选项模式 + 最高字数档',
      input: input({
        userConfig: { ...USER_CONFIG, pref_show_options: true, pref_word_count: '800+' },
      }),
    },
    {
      name: '只有开场白的新会话',
      input: input({ history: [{ role: 'assistant', content: FIRST_MES }] }),
    },
  ];

  for (const { name, input: engineInput } of cases) {
    it(`${name}：无自定义手写要求时 messages 与 bot 逐条一致`, () => {
      const expected = botBuildMessages(
        engineInput.character,
        engineInput.history.map((m) => ({ role: m.role, content: m.content })),
        botEnhancedPrompt(
          engineInput.instructions,
          engineInput.userConfig,
          engineInput.slotModes,
          engineInput.userInput
        )
      );

      expect(buildPrompt(engineInput).messages).toEqual(expected);
    });
  }

  it('带自定义指令：每轮 user 消息与 bot 格式完全一致，同时额外多一条用户专属 system 消息', () => {
    const engineInput = input({
      userConfig: { ...USER_CONFIG, pref_custom_instructions: '第二人称，多写心理活动' },
    });
    const botMessages = botBuildMessages(
      engineInput.character,
      engineInput.history.map((m) => ({ role: m.role, content: m.content })),
      botEnhancedPrompt(
        engineInput.instructions,
        engineInput.userConfig,
        engineInput.slotModes,
        engineInput.userInput
      )
    );

    const actual = buildPrompt(engineInput).messages;
    // 角色卡、历史与最后一条 user 消息逐字等于旧格式，中间仅多出 index 1 的用户专属 system 区
    expect([actual[0], ...actual.slice(2)]).toEqual(botMessages);
    expect(actual[1]?.role).toBe('system');
    expect(actual[1]?.content).toContain('<user_custom_rules priority="highest_override">');
    expect(actual[1]?.content).toContain('第二人称，多写心理活动');
  });
});
