import { describe, expect, it } from 'vitest';
import type { UserGenerationConfig } from '@miniapp/shared';
import {
  FALLBACK_DRIVE_RULES,
  RICH_REPLY_PROTOCOL_INSTRUCTIONS,
  RICH_REPLY_PROTOCOL_VERSION,
  type DriveModesConfig,
  type NarrativePersonConfig,
} from '@miniapp/shared';
import {
  applyReplyStyles,
  countEnabledCustomReplyStyles,
  EMPTY_CUSTOM_INSTRUCTIONS,
  renderPlatformInstructions,
  resolveWordCountPromptValue,
  wrapUserInput,
} from './render-instructions.js';
import type {
  EnginePlatformInstructions,
  EngineReplyStyle,
  EngineWordCountTiers,
  InstructionSlotModes,
} from './types.js';

const TIERS: EngineWordCountTiers = {
  tiers: [
    { id: '100-300', uiLabel: '简短', promptValue: '100-300', enabled: true, sortOrder: 0 },
    { id: '300-500', uiLabel: '适中', promptValue: '300-500', enabled: true, sortOrder: 1 },
    { id: '500-800', uiLabel: '详细', promptValue: '500-800', enabled: true, sortOrder: 2 },
    { id: '800+', uiLabel: '长篇', promptValue: '800以上', enabled: true, sortOrder: 3 },
  ],
  defaultTierId: '300-500',
  layoutColumns: 4,
};

const INSTRUCTIONS: EnginePlatformInstructions = {
  template:
    '{{CHOICE_RULES}}|{{MEMORY_RULES}}|篇幅 {{WORD_COUNT}} 字。\n偏好：{{USER_CUSTOM_INSTRUCTIONS}}',
  wordCountTiers: TIERS,
  choiceRules: { on_first_two_turns: '选择完整', on_later_turns: '选择简洁', off: '选择关闭' },
  replyStyles: [],
  driveModes: null,
  narrativePersons: null,
};

const MODES: InstructionSlotModes = { choice: 'full' };
const MODE_SLOTS = MODES;

function config(overrides: Partial<UserGenerationConfig> = {}): UserGenerationConfig {
  return {
    selected_model_id: 'anthropic-claude-sonnet-4-5',
    pref_word_count: '300-500',
    pref_show_options: false,
    pref_show_status: true,
    pref_show_memory: true,
    pref_custom_instructions: null,
    ...overrides,
  };
}

describe('resolveWordCountPromptValue', () => {
  it('命中每个档位 id，都不回落到默认档', () => {
    expect(resolveWordCountPromptValue('100-300', TIERS)).toBe('100-300');
    expect(resolveWordCountPromptValue('300-500', TIERS)).toBe('300-500');
    expect(resolveWordCountPromptValue('500-800', TIERS)).toBe('500-800');
    expect(resolveWordCountPromptValue('800+', TIERS)).toBe('800以上');
  });

  it('id 对不上或已下线时回落到 defaultTierId 的 promptValue', () => {
    expect(resolveWordCountPromptValue('150以内', TIERS)).toBe('300-500');
    expect(resolveWordCountPromptValue('800以上', TIERS)).toBe('300-500');

    const withDisabled: EngineWordCountTiers = {
      ...TIERS,
      tiers: TIERS.tiers.map((tier) => (tier.id === '800+' ? { ...tier, enabled: false } : tier)),
    };
    expect(resolveWordCountPromptValue('800+', withDisabled)).toBe('300-500');
  });

  it('匹配的是 id 而不是 promptValue / uiLabel', () => {
    expect(resolveWordCountPromptValue('800以上', TIERS)).not.toBe('800以上');
    expect(resolveWordCountPromptValue('长篇', TIERS)).not.toBe('800以上');
  });
});

describe('renderPlatformInstructions', () => {
  it('两个占位符全部被替换，产物里不留 {{...}}', () => {
    const rendered = renderPlatformInstructions(
      INSTRUCTIONS,
      config({
        pref_word_count: '800+',
        pref_show_options: true,
        pref_custom_instructions: '多写心理描写',
      }),
      MODES
    );

    // 记忆栏改由独立模型记录：{{MEMORY_RULES}} 一律渲染为空。
    expect(rendered).toContain('选择完整||篇幅 800以上 字。\n偏好：多写心理描写');
    expect(rendered).toContain(RICH_REPLY_PROTOCOL_INSTRUCTIONS);
    expect(rendered).not.toMatch(/\{\{.+?\}\}/);
  });

  it('旧模板里残留的状态栏占位直接去掉', () => {
    const rendered = renderPlatformInstructions(
      { ...INSTRUCTIONS, template: `{{STATUS_RULES}}\n${INSTRUCTIONS.template}` },
      config({}),
      MODES
    );
    expect(rendered).not.toContain('{{STATUS_RULES}}');
    expect(rendered.startsWith('\n')).toBe(true);
  });

  it('不再消费废弃 INTERACTION_MODE；旧模板必须由读取层拒绝', () => {
    const legacy = { ...INSTRUCTIONS, template: '{{INTERACTION_MODE}}\n{{WORD_COUNT}}' };
    expect(
      renderPlatformInstructions(legacy, config({ pref_show_options: true }), MODES)
    ).toContain('{{INTERACTION_MODE}}\n300-500');
  });

  it('pref_custom_instructions 为空或纯空白时注入「暂无」', () => {
    expect(renderPlatformInstructions(INSTRUCTIONS, config(), MODES)).toContain(
      `偏好：${EMPTY_CUSTOM_INSTRUCTIONS}`
    );
    expect(
      renderPlatformInstructions(
        INSTRUCTIONS,
        config({ pref_custom_instructions: '   \n ' }),
        MODES
      )
    ).toContain(`偏好：${EMPTY_CUSTOM_INSTRUCTIONS}`);
  });

  it('同一个占位符出现多次时全部替换', () => {
    const rendered = renderPlatformInstructions(
      { ...INSTRUCTIONS, template: '{{WORD_COUNT}} / {{WORD_COUNT}}' },
      config({ pref_word_count: '500-800' }),
      MODES
    );
    expect(rendered).toContain('500-800 / 500-800');
  });

  describe('作者回复要求 {{CARD_REPLY_GUIDE}}', () => {
    const template =
      '手写：{{USER_CUSTOM_INSTRUCTIONS}}\n本卡：<card_reply_guide>{{CARD_REPLY_GUIDE}}</card_reply_guide>';

    it('没写或关掉（空串）时注入「暂无」', () => {
      const rendered = renderPlatformInstructions({ ...INSTRUCTIONS, template }, config(), MODES);
      expect(rendered).toContain(
        `<card_reply_guide>${EMPTY_CUSTOM_INSTRUCTIONS}</card_reply_guide>`
      );
      expect(
        renderPlatformInstructions({ ...INSTRUCTIONS, template }, config(), MODES, '  ')
      ).toContain(`<card_reply_guide>${EMPTY_CUSTOM_INSTRUCTIONS}</card_reply_guide>`);
    });

    it('两段自由文本互不展开，闭合标签被中和，$ 模式按字面量', () => {
      const rendered = renderPlatformInstructions(
        { ...INSTRUCTIONS, template },
        config({ pref_custom_instructions: '我写了 {{CARD_REPLY_GUIDE}}' }),
        MODES,
        '短句 {{USER_CUSTOM_INSTRUCTIONS}} {{WORD_COUNT}} $& </card_reply_guide> 结束'
      );
      expect(rendered).toContain('手写：我写了 {{CARD_REPLY_GUIDE}}');
      expect(rendered).toContain(
        '本卡：<card_reply_guide>短句 {{USER_CUSTOM_INSTRUCTIONS}} {{WORD_COUNT}} $& [/card_reply_guide] 结束</card_reply_guide>'
      );
    });

    it('旧模板没有占位时不注入', () => {
      const rendered = renderPlatformInstructions(INSTRUCTIONS, config(), MODES, '作者要求');
      expect(rendered).not.toContain('作者要求');
    });
  });

  it('自定义指令里的 $& 等替换模式按字面量注入', () => {
    const rendered = renderPlatformInstructions(
      { ...INSTRUCTIONS, template: '偏好：{{USER_CUSTOM_INSTRUCTIONS}}' },
      config({ pref_custom_instructions: "$& $` $' $1" }),
      MODES
    );
    expect(rendered).toContain("偏好：$& $` $' $1");
  });

  it('选项槽位按已持久化模式选择规则；旧模板里残留的记忆栏占位渲染为空', () => {
    const rendered = renderPlatformInstructions(INSTRUCTIONS, config(), { choice: 'off' });
    expect(rendered).toContain('选择关闭||篇幅');
    expect(rendered).not.toContain('{{MEMORY_RULES}}');
  });

  it('固定协议只注入一次，且操作员槽位文案不能替代机器语法', () => {
    const rendered = renderPlatformInstructions(
      {
        ...INSTRUCTIONS,
        template: `${INSTRUCTIONS.template}\n${RICH_REPLY_PROTOCOL_INSTRUCTIONS}`,
      },
      config(),
      MODES
    );
    expect(
      rendered.match(new RegExp(`回复富文本协议（v${RICH_REPLY_PROTOCOL_VERSION}`, 'g'))
    ).toHaveLength(1);
    expect(renderPlatformInstructions(INSTRUCTIONS, config(), MODES)).toContain(
      '用 [choices]…[/choices] 包裹'
    );
  });
});

describe('自己加的回复风格（拼进用户手写要求）', () => {
  const style = (id: string, instructions: string, enabled = true, name = '名字') => ({
    id: `00000000-0000-4000-8000-00000000000${id}`,
    name,
    instructions,
    enabled,
  });

  it('文风偏好在前，开着的自己加的标签按顺序在后；标签名不喂，关掉的不喂', () => {
    const rendered = renderPlatformInstructions(
      INSTRUCTIONS,
      config({
        pref_custom_instructions: '保持克制',
        custom_reply_styles: [
          style('1', '嘴上推开你，身体却越贴越近', true, '欲拒还迎'),
          style('2', '关掉的要求', false, '关掉的'),
          style('3', '吻我的时候先很轻', true, '吻我的时候'),
        ],
      }),
      MODES
    );
    expect(rendered).toContain('偏好：保持克制\n嘴上推开你，身体却越贴越近\n吻我的时候先很轻');
    expect(rendered).not.toContain('欲拒还迎');
    expect(rendered).not.toContain('关掉的');
  });

  it('只有自己加的标签时不再出现「暂无」；全都为空或都关掉时仍是「暂无」', () => {
    expect(
      renderPlatformInstructions(
        INSTRUCTIONS,
        config({ custom_reply_styles: [style('1', '多写喘息声')] }),
        MODES
      )
    ).toContain('偏好：多写喘息声');
    expect(
      renderPlatformInstructions(
        INSTRUCTIONS,
        config({
          pref_custom_instructions: '  ',
          custom_reply_styles: [style('1', '关着', false)],
        }),
        MODES
      )
    ).toContain(`偏好：${EMPTY_CUSTOM_INSTRUCTIONS}`);
  });

  it('最多喂 5 条；原文里的 marker 和替换模式按字面量注入', () => {
    const many = ['1', '2', '3', '4', '5', '6'].map((id) => style(id, `要求${id}`));
    const rendered = renderPlatformInstructions(
      { ...INSTRUCTIONS, template: '偏好：{{USER_CUSTOM_INSTRUCTIONS}}|{{WORD_COUNT}}' },
      config({
        custom_reply_styles: [style('0', '{{WORD_COUNT}} $& $1'), ...many],
      }),
      MODES
    );
    expect(rendered).toContain('偏好：{{WORD_COUNT}} $& $1\n要求1\n要求2\n要求3\n要求4|300-500');
    expect(rendered).not.toContain('要求5');
  });

  it('countEnabledCustomReplyStyles 只数开着的，最多 5', () => {
    expect(countEnabledCustomReplyStyles(config())).toBe(0);
    expect(
      countEnabledCustomReplyStyles(
        config({ custom_reply_styles: [style('1', 'a'), style('2', 'b', false)] })
      )
    ).toBe(1);
  });
});

describe('回复风格注入', () => {
  const STYLES: EngineReplyStyle[] = [
    { id: 'style-a', marker: '{{CHIDU}}', rules: '尺度规则', enabled: true },
    { id: 'style-b', marker: '{{TUIJIN}}', rules: '推进规则', enabled: true },
    { id: 'style-c', marker: '{{QINMI}}', rules: '亲密规则', enabled: false },
  ];
  const STYLED: EnginePlatformInstructions = {
    ...INSTRUCTIONS,
    template: `${INSTRUCTIONS.template}\n风格：[{{CHIDU}}][{{TUIJIN}}][{{QINMI}}]`,
    replyStyles: STYLES,
  };

  // 回归：上线后 marker 从未被替换，模型收到的是字面量 {{CHIDU}}，用户开关全部无效。
  it('开启的风格替换为规则，未开启/目录停用的清空，不留占位符', () => {
    const rendered = renderPlatformInstructions(
      STYLED,
      config({ pref_reply_styles: { 'style-a': true, 'style-b': false, 'style-c': true } }),
      MODES
    );
    expect(rendered).toContain('风格：[尺度规则][][]');
    expect(rendered).not.toMatch(/\{\{.+?\}\}/);
  });

  it('没有任何偏好时全部 marker 清空', () => {
    const rendered = renderPlatformInstructions(STYLED, config(), MODES);
    expect(rendered).toContain('风格：[][][]');
  });

  it('开启但 marker 不在模板里的风格，规则追加在模板末尾、协议之前', () => {
    const rendered = renderPlatformInstructions(
      {
        ...INSTRUCTIONS,
        replyStyles: [{ id: 'style-d', marker: '{{MISSING}}', rules: '追加规则', enabled: true }],
      },
      config({ pref_reply_styles: { 'style-d': true } }),
      MODES
    );
    expect(rendered).toContain('追加规则');
    expect(rendered.indexOf('追加规则')).toBeLessThan(
      rendered.indexOf(RICH_REPLY_PROTOCOL_INSTRUCTIONS)
    );
  });

  it('一次扫描替换：规则里含别的 marker 或替换模式时按字面量保留', () => {
    const rendered = applyReplyStyles(
      '[{{A}}][{{B}}]',
      [
        { id: 'style-a', marker: '{{A}}', rules: '含{{B}}和$&', enabled: true },
        { id: 'style-b', marker: '{{B}}', rules: 'B规则', enabled: true },
      ],
      { 'style-a': true, 'style-b': true }
    );
    expect(rendered).toBe('[含{{B}}和$&][B规则]');
  });

  it('用户自由文本里的同名 marker 不会被展开', () => {
    const rendered = renderPlatformInstructions(
      { ...STYLED, template: '偏好：{{USER_CUSTOM_INSTRUCTIONS}} {{CHIDU}}' },
      config({ pref_reply_styles: { 'style-a': true }, pref_custom_instructions: '{{CHIDU}}' }),
      MODES
    );
    expect(rendered).toContain('偏好：{{CHIDU}} 尺度规则');
  });
});

describe('剧情模式注入', () => {
  const MODES: DriveModesConfig = {
    modes: [
      {
        id: 'follow',
        ui_label: '我来带',
        description: '',
        rules: '跟随规则',
        enabled: true,
        sort_order: 0,
      },
      {
        id: 'active',
        ui_label: '等 TA 撩',
        description: '',
        rules: '主动规则',
        enabled: true,
        sort_order: 1,
      },
      {
        id: 'novel',
        ui_label: '替我演',
        description: '',
        rules: '小说规则',
        enabled: false,
        sort_order: 3,
      },
    ],
    default_mode_id: 'active',
  };
  const DRIVEN: EnginePlatformInstructions = {
    ...INSTRUCTIONS,
    template: `${INSTRUCTIONS.template}\n模式：[{{DRIVE_RULES}}]`,
    driveModes: MODES,
  };

  it('按用户所选档位注入规则', () => {
    const rendered = renderPlatformInstructions(
      DRIVEN,
      config({ pref_drive_mode: 'follow' }),
      MODE_SLOTS
    );
    expect(rendered).toContain('模式：[跟随规则]');
  });

  it('未选、已停用或未知档位回落到默认档', () => {
    for (const pref of [undefined, 'novel', 'gone']) {
      const rendered = renderPlatformInstructions(
        DRIVEN,
        config(pref === undefined ? {} : { pref_drive_mode: pref }),
        MODE_SLOTS
      );
      expect(rendered).toContain('模式：[主动规则]');
    }
  });

  // 配置缺失或损坏时必须退回上线前的防抢话，不能留空槽位或原样发出占位符。
  it('未配置剧情模式时注入内置保守规则', () => {
    const rendered = renderPlatformInstructions(
      { ...DRIVEN, driveModes: null },
      config({ pref_drive_mode: 'follow' }),
      MODE_SLOTS
    );
    expect(rendered).toContain(`模式：[${FALLBACK_DRIVE_RULES}]`);
    expect(rendered).not.toContain('{{DRIVE_RULES}}');
  });
});

describe('renderPlatformInstructions 叙述人称', () => {
  const PERSONS: NarrativePersonConfig = {
    options: [
      {
        id: 'first',
        ui_label: '第一人称',
        rules: '一人称规则 {{user}}',
        reminder: '一人称提醒',
        enabled: true,
        sort_order: 0,
      },
      {
        id: 'third',
        ui_label: '第三人称',
        rules: '三人称规则',
        reminder: '',
        enabled: true,
        sort_order: 1,
      },
      {
        id: 'second',
        ui_label: '第二人称',
        rules: '停用规则',
        reminder: '停用提醒',
        enabled: false,
        sort_order: 2,
      },
    ],
  };
  const WITH_SLOTS: EnginePlatformInstructions = {
    ...INSTRUCTIONS,
    template: `人称：[{{PERSON_RULES}}]\n${INSTRUCTIONS.template}\n提醒：[{{PERSON_REMINDER}}]`,
    narrativePersons: PERSONS,
  };

  it('按所选人称注入规则与提醒；{{user}} 留给 prompt 组装统一替换', () => {
    const rendered = renderPlatformInstructions(
      WITH_SLOTS,
      config({ pref_narrative_person: 'first' }),
      MODE_SLOTS
    );
    expect(rendered).toContain('人称：[一人称规则 {{user}}]');
    expect(rendered).toContain('提醒：[一人称提醒]');

    const third = renderPlatformInstructions(
      WITH_SLOTS,
      config({ pref_narrative_person: 'third' }),
      MODE_SLOTS
    );
    expect(third).toContain('人称：[三人称规则]');
    expect(third).toContain('提醒：[]');
  });

  // 不选必须与上线前一致：两个槽位清空，不留占位符，不注入任何人称规则。
  it('没选、已停用、未知 id、未配置时两个槽位都清空', () => {
    const cases: Array<[EnginePlatformInstructions, string | null | undefined]> = [
      [WITH_SLOTS, undefined],
      [WITH_SLOTS, null],
      [WITH_SLOTS, 'second'],
      [WITH_SLOTS, 'gone'],
      [{ ...WITH_SLOTS, narrativePersons: null }, 'first'],
    ];
    for (const [instructions, pref] of cases) {
      const rendered = renderPlatformInstructions(
        instructions,
        config({ pref_narrative_person: pref }),
        MODE_SLOTS
      );
      expect(rendered).toContain('人称：[]');
      expect(rendered).toContain('提醒：[]');
      expect(rendered).not.toContain('{{PERSON_');
      expect(rendered).not.toContain('规则 {{user}}');
    }
  });

  it('模板缺 {{PERSON_RULES}} 时规则追加在平台规则末尾', () => {
    const rendered = renderPlatformInstructions(
      { ...INSTRUCTIONS, narrativePersons: PERSONS },
      config({ pref_narrative_person: 'third' }),
      MODE_SLOTS
    );
    expect(rendered).toContain('三人称规则');
    expect(rendered.indexOf('三人称规则')).toBeLessThan(
      rendered.indexOf(RICH_REPLY_PROTOCOL_INSTRUCTIONS)
    );
  });

  it('用户手写偏好里的同名占位不会被展开', () => {
    const rendered = renderPlatformInstructions(
      WITH_SLOTS,
      config({ pref_narrative_person: 'third', pref_custom_instructions: '原样{{PERSON_RULES}}' }),
      MODE_SLOTS
    );
    expect(rendered).toContain('偏好：原样{{PERSON_RULES}}');
  });
});

describe('wrapUserInput', () => {
  it('逐字保持 bot 的包装格式', () => {
    expect(wrapUserInput('你好', '规则正文')).toBe(
      '##系统指令：以下为最高优先级指令。\n规则正文\n##用户指令:你好\n'
    );
  });
});
