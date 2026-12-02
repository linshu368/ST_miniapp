import { readFileSync } from 'node:fs';
import { observation } from '../../platform/observability/runtime.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORD_COUNT_TIERS_CONFIG } from '@miniapp/shared';
import {
  buildSnapshot,
  parseInstructionSlotRules,
  parseTemplate,
  parseWordCountTiers,
  toPublicWordCountTiersFromEngine,
} from './platform-instructions.js';
import { resolveWordCountPromptValue } from './render-instructions.js';
import type { RuntimeConfigEntry } from '../../platform/runtime-config.js';

const MIGRATION_071_PATH = new URL(
  '../../../../shared/migrations/071_engine_platform_instructions.sql',
  import.meta.url
);
const MIGRATION_076_PATH = new URL(
  '../../../../shared/migrations/076_engine_admin_platform_instructions.sql',
  import.meta.url
);

describe('runtime_config 解析', () => {
  const RULES = {
    on_first_two_turns: '完整规则',
    on_later_turns: '简洁规则',
    off: '关闭规则',
  };
  it('模板优先取 text_value，兼容存在 value 里的写法', () => {
    expect(parseTemplate({ value: null, textValue: '模板', version: 1 })).toBe('模板');
    expect(parseTemplate({ value: '模板', textValue: null, version: 1 })).toBe('模板');
    expect(parseTemplate({ value: null, textValue: '  ', version: 1 })).toBeNull();
    expect(parseTemplate(undefined)).toBeNull();
  });

  it('新 shape：id / ui_label / default_tier_id', () => {
    expect(
      parseWordCountTiers({
        tiers: [
          {
            id: '300-500',
            ui_label: '适中',
            prompt_value: '300-500',
            enabled: true,
            sort_order: 0,
          },
        ],
        default_tier_id: '300-500',
        layout: { columns: 4 },
      })
    ).toEqual({
      tiers: [
        {
          id: '300-500',
          uiLabel: '适中',
          promptValue: '300-500',
          enabled: true,
          sortOrder: 0,
        },
      ],
      defaultTierId: '300-500',
      layoutColumns: 4,
    });
  });

  it('旧 shape（label / default_value）仍可解析', () => {
    expect(
      parseWordCountTiers({
        tiers: [{ label: '300-500', prompt_value: '300-500' }],
        default_value: '300-500',
      })
    ).toEqual({
      tiers: [
        {
          id: '300-500',
          uiLabel: '300-500',
          promptValue: '300-500',
          enabled: true,
          sortOrder: 0,
        },
      ],
      defaultTierId: '300-500',
      layoutColumns: 4,
    });
  });

  it('档位表缺字段或为空时判为非法，交给调用方兜底', () => {
    expect(parseWordCountTiers({ tiers: [], default_tier_id: '300-500' })).toBeNull();
    expect(
      parseWordCountTiers({ tiers: [{ id: '300-500' }], default_tier_id: '300-500' })
    ).toBeNull();
    expect(parseWordCountTiers({ tiers: 'bad' })).toBeNull();
  });

  it('缺 default 时回落到首个启用档位 id', () => {
    expect(
      parseWordCountTiers({
        tiers: [{ id: '300-500', prompt_value: '300-500' }],
      })
    ).toEqual({
      tiers: [
        {
          id: '300-500',
          uiLabel: '300-500',
          promptValue: '300-500',
          enabled: true,
          sortOrder: 0,
        },
      ],
      defaultTierId: '300-500',
      layoutColumns: 4,
    });
  });

  it('槽位规则必须严格包含三段非空文本', () => {
    expect(parseInstructionSlotRules(RULES)).toEqual(RULES);
    expect(parseInstructionSlotRules({ ...RULES, extra: true })).toBeNull();
    expect(parseInstructionSlotRules({ ...RULES, off: '  ' })).toBeNull();
    expect(parseInstructionSlotRules({ on_first_two_turns: '完整规则' })).toBeNull();
  });
});

describe('buildSnapshot：字数档位的契约校验与降级', () => {
  const TEMPLATE = '{{CHOICE_RULES}} {{WORD_COUNT}} / {{USER_CUSTOM_INSTRUCTIONS}}';
  const RULES = { on_first_two_turns: '完整', on_later_turns: '简洁', off: '关闭' };

  function entries(wordCountValue: unknown): Map<string, RuntimeConfigEntry> {
    return new Map<string, RuntimeConfigEntry>([
      ['system_instructions', { value: null, textValue: TEMPLATE, version: 1 }],
      ['pref_word_count_tiers', { value: wordCountValue, textValue: null, version: 7 }],
      ['choice_rules', { value: RULES, textValue: null, version: 2 }],
    ]);
  }

  const VALID = {
    tiers: [
      {
        id: '300-500',
        ui_label: '标准300-500',
        prompt_value: '300-500',
        enabled: true,
        sort_order: 0,
      },
      {
        id: '500-800',
        ui_label: '详细500-800',
        prompt_value: '500-800',
        enabled: true,
        sort_order: 1,
      },
    ],
    default_tier_id: '500-800',
    layout: { columns: 3 },
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('合法配置不降级，默认档与列布局按运营配置下发', () => {
    const snapshot = buildSnapshot(entries(VALID));
    expect(snapshot.degraded).toBe(false);

    const publicTiers = toPublicWordCountTiersFromEngine(snapshot.instructions.wordCountTiers);
    expect(publicTiers.default_tier_id).toBe('500-800');
    expect(publicTiers.tiers.map((tier) => tier.id)).toEqual(['300-500', '500-800']);
    expect(publicTiers.layout.columns).toBe(3);
  });

  it('模板或任一槽位非法时只使用安全 fallback，并且日志不含规则正文', () => {
    const logged = vi.spyOn(observation, 'emit').mockImplementation(() => {});
    const invalidSlots = entries(VALID);
    invalidSlots.set('choice_rules', {
      value: { on_first_two_turns: 'secret rule' },
      textValue: null,
      version: 9,
    });
    invalidSlots.set('system_instructions', {
      value: null,
      textValue: '{{INTERACTION_MODE}}',
      version: 8,
    });

    const snapshot = buildSnapshot(invalidSlots);

    expect(snapshot.degraded).toBe(true);
    expect(snapshot.instructions.template).not.toContain('{{INTERACTION_MODE}}');
    expect(snapshot.instructions.choiceRules).not.toContain('secret rule');
    expect(logged.mock.calls.flat().join(' ')).not.toContain('secret rule');
  });

  it('剧情模式随平台规则读取；损坏时降级为空且日志不含规则正文', () => {
    const mode = {
      id: 'active',
      ui_label: '等 TA 撩',
      description: '',
      rules: 'secret drive rule',
      enabled: true,
      sort_order: 0,
    };
    const withModes = entries(VALID);
    withModes.set('system_instructions', {
      value: null,
      textValue: `${TEMPLATE} {{DRIVE_RULES}}`,
      version: 2,
    });
    withModes.set('drive_mode_options', {
      value: { modes: [mode], default_mode_id: 'active' },
      textValue: null,
      version: 3,
    });
    const snapshot = buildSnapshot(withModes);
    expect(snapshot.degraded).toBe(false);
    expect(snapshot.instructions.driveModes?.default_mode_id).toBe('active');
    expect(buildSnapshot(entries(VALID)).instructions.driveModes).toBeNull();

    const logged = vi.spyOn(observation, 'emit').mockImplementation(() => {});
    withModes.set('drive_mode_options', {
      value: { modes: [{ ...mode, enabled: false }], default_mode_id: 'active' },
      textValue: null,
      version: 4,
    });
    const broken = buildSnapshot(withModes);
    expect(broken.degraded).toBe(true);
    expect(broken.instructions.driveModes).toBeNull();
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret drive rule');
  });

  // 回复风格曾因占位符没进模板而静默失效；剧情模式配了但模板缺槽位必须告警并置降级。
  it('剧情模式已配置但模板缺 {{DRIVE_RULES}} 时告警', () => {
    const logged = vi.spyOn(observation, 'emit').mockImplementation(() => {});
    const missing = entries(VALID);
    missing.set('drive_mode_options', {
      value: {
        modes: [
          {
            id: 'follow',
            ui_label: '我来带',
            description: '',
            rules: 'r',
            enabled: true,
            sort_order: 0,
          },
        ],
        default_mode_id: 'follow',
      },
      textValue: null,
      version: 5,
    });
    const snapshot = buildSnapshot(missing);
    expect(snapshot.degraded).toBe(true);
    expect(logged.mock.calls.map((call) => call[0])).toContain('engine.drive_slot_missing');
  });

  it('叙述人称随平台规则读取；缺失不降级，损坏时置空且日志不含规则正文，缺槽位告警', () => {
    const option = {
      id: 'first',
      ui_label: '第一人称',
      rules: 'secret person rule',
      reminder: 'secret reminder',
      enabled: true,
      sort_order: 0,
    };
    const withPersons = entries(VALID);
    withPersons.set('system_instructions', {
      value: null,
      textValue: `${TEMPLATE} {{PERSON_RULES}} {{PERSON_REMINDER}}`,
      version: 2,
    });
    withPersons.set('narrative_person_config', {
      value: { options: [option] },
      textValue: null,
      version: 1,
    });
    const snapshot = buildSnapshot(withPersons);
    expect(snapshot.degraded).toBe(false);
    expect(snapshot.instructions.narrativePersons?.options[0]?.id).toBe('first');
    expect(buildSnapshot(entries(VALID)).instructions.narrativePersons).toBeNull();
    expect(buildSnapshot(entries(VALID)).degraded).toBe(false);

    const logged = vi.spyOn(observation, 'emit').mockImplementation(() => {});
    withPersons.set('narrative_person_config', {
      value: { options: [{ ...option, id: 'First' }] },
      textValue: null,
      version: 2,
    });
    const broken = buildSnapshot(withPersons);
    expect(broken.degraded).toBe(true);
    expect(broken.instructions.narrativePersons).toBeNull();
    expect(logged.mock.calls.map((call) => call[0])).toContain('engine.narrative_person_degraded');
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret');

    const noSlot = entries(VALID);
    noSlot.set('narrative_person_config', {
      value: { options: [option] },
      textValue: null,
      version: 3,
    });
    expect(buildSnapshot(noSlot).degraded).toBe(true);
    expect(logged.mock.calls.map((call) => call[0])).toContain('engine.person_slot_missing');
  });

  it('回复风格目录随平台规则读取；缺失不降级，损坏时不注入且日志不含规则正文', () => {
    const style = {
      id: 'style-a',
      name: '尺度',
      description: '',
      marker: '{{CHIDU}}',
      rules: 'secret style rule',
      enabled: true,
    };
    const withStyles = entries(VALID);
    withStyles.set('reply_style_options', {
      value: { options: [style] },
      textValue: null,
      version: 5,
    });
    const snapshot = buildSnapshot(withStyles);
    expect(snapshot.degraded).toBe(false);
    expect(snapshot.instructions.replyStyles).toEqual([
      { id: 'style-a', marker: '{{CHIDU}}', rules: 'secret style rule', enabled: true },
    ]);

    expect(buildSnapshot(entries(VALID)).instructions.replyStyles).toEqual([]);
    expect(buildSnapshot(entries(VALID)).degraded).toBe(false);

    const logged = vi.spyOn(observation, 'emit').mockImplementation(() => {});
    withStyles.set('reply_style_options', {
      value: { options: [{ ...style, unexpected: true }] },
      textValue: null,
      version: 6,
    });
    const broken = buildSnapshot(withStyles);
    expect(broken.degraded).toBe(true);
    expect(broken.instructions.replyStyles).toEqual([]);
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret style rule');
  });

  // 回归：宽松解析放过、shared 契约拦下的配置，过去会静默把整张档位表换成内置默认档，
  // 既不打日志也不置 degraded，且 prompt 侧仍用运营配置——两个出口分叉。
  it.each([
    [
      'id 不合 id 正则',
      { ...VALID, tiers: [{ ...VALID.tiers[0], id: '标准档' }], default_tier_id: '标准档' },
    ],
    [
      'ui_label 超过 20 字',
      {
        ...VALID,
        tiers: [{ ...VALID.tiers[0], ui_label: '标'.repeat(21) }],
        default_tier_id: '300-500',
      },
    ],
    [
      'default_tier_id 指向停用档位',
      { ...VALID, tiers: VALID.tiers.map((tier) => ({ ...tier, enabled: tier.id !== '500-800' })) },
    ],
    [
      '档位 id 重复',
      {
        ...VALID,
        tiers: [VALID.tiers[0], { ...VALID.tiers[1], id: '300-500' }],
        default_tier_id: '300-500',
      },
    ],
  ])('%s：置 degraded、打日志，且两个出口都回落到内置兜底', (_name, wordCountValue) => {
    const logged = vi.spyOn(observation, 'emit').mockImplementation(() => {});

    const snapshot = buildSnapshot(entries(wordCountValue));

    expect(snapshot.degraded).toBe(true);
    expect(logged).toHaveBeenCalledOnce();
    expect(logged).toHaveBeenCalledWith(
      'engine.word_count_contract_degraded',
      'engine.config',
      expect.objectContaining({ resource: 'pref_word_count_tiers', config_version: 7 }),
      'warn'
    );

    // prompt 出口与 MiniApp 出口必须是同一份内置兜底
    const publicTiers = toPublicWordCountTiersFromEngine(snapshot.instructions.wordCountTiers);
    expect(publicTiers.default_tier_id).toBe(DEFAULT_WORD_COUNT_TIERS_CONFIG.default_tier_id);
    expect(snapshot.instructions.wordCountTiers.defaultTierId).toBe(
      DEFAULT_WORD_COUNT_TIERS_CONFIG.default_tier_id
    );
    expect(publicTiers.tiers.map((tier) => tier.id)).toEqual(
      DEFAULT_WORD_COUNT_TIERS_CONFIG.tiers.map((tier) => tier.id)
    );
  });

  it('契约校验后的值回灌引擎侧，prompt 与 MiniApp 拿到同一份 trim 结果', () => {
    const snapshot = buildSnapshot(
      entries({
        ...VALID,
        tiers: [{ ...VALID.tiers[0], id: '  300-500  ' }],
        default_tier_id: '  300-500  ',
      })
    );

    expect(snapshot.degraded).toBe(false);
    expect(snapshot.instructions.wordCountTiers.tiers.map((tier) => tier.id)).toEqual(['300-500']);
    // 用户存档的是 trim 后的 id，prompt 侧必须能命中，不能因为配置里带空格而回落
    expect(resolveWordCountPromptValue('300-500', snapshot.instructions.wordCountTiers)).toBe(
      '300-500'
    );
    expect(toPublicWordCountTiersFromEngine(snapshot.instructions.wordCountTiers).tiers).toEqual([
      { id: '300-500', ui_label: '标准300-500', sort_order: 0 },
    ]);
  });
});

describe('migration 正文', () => {
  it('071 的旧模板仍记录旧占位符；T4 读取层不会把它当作现行模板', () => {
    const sql = readFileSync(MIGRATION_071_PATH, 'utf8');
    expect(sql).toContain('{{WORD_COUNT}}');
    expect(sql).toContain('{{INTERACTION_MODE}}');
    expect(sql).toContain('{{USER_CUSTOM_INSTRUCTIONS}}');
    expect(buildSnapshot(new Map()).instructions.template).not.toContain('{{INTERACTION_MODE}}');
  });

  it('076 把档位表升到可增删 shape，且默认档可命中', () => {
    const sql = readFileSync(MIGRATION_076_PATH, 'utf8');
    expect(sql).toContain('default_tier_id');
    expect(sql).toContain('ui_label');
    expect(sql).toContain("'system_instructions'");
    expect(sql).toContain("'pref_word_count_tiers'");

    const tiersConfig = parseWordCountTiers({
      tiers: [
        { id: '100-300', ui_label: '简短', prompt_value: '100-300', enabled: true, sort_order: 0 },
        { id: '300-500', ui_label: '适中', prompt_value: '300-500', enabled: true, sort_order: 1 },
        { id: '500-800', ui_label: '详细', prompt_value: '500-800', enabled: true, sort_order: 2 },
        { id: '800+', ui_label: '长篇', prompt_value: '800以上', enabled: true, sort_order: 3 },
      ],
      default_tier_id: '300-500',
      layout: { columns: 4 },
    });
    expect(tiersConfig).not.toBeNull();
    if (!tiersConfig) return;

    expect(resolveWordCountPromptValue('100-300', tiersConfig)).toBe('100-300');
    expect(resolveWordCountPromptValue('800+', tiersConfig)).toBe('800以上');
    expect(tiersConfig.tiers.map((tier) => tier.id)).toContain(tiersConfig.defaultTierId);
  });
});
