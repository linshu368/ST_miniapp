import {
  CHAT_RECOVERY_CONFIG_KEY,
  ChatRecoveryConfigSchema,
  DEFAULT_DRIVE_MODES_CONFIG,
  DEFAULT_FREE_ZONE_CONFIG,
  DEFAULT_LLM_PROVIDER_ROUTING_CONFIG,
  DEFAULT_LLM_RELAY_PROVIDER_CONFIG,
  DEFAULT_NARRATIVE_PERSON_CONFIG,
  DEFAULT_STATUS_MEMORY_MODEL_CONFIG,
  DEFAULT_STORY_MEMORY_CONFIG,
  DEFAULT_STORY_MEMORY_PROMPT,
  DEFAULT_WORD_COUNT_TIERS_CONFIG,
  DRIVE_MODE_OPTIONS_KEY,
  DriveModesConfigSchema,
  FREE_ZONE_CONFIG_KEY,
  FreeZoneConfigSchema,
  INITIAL_CHAT_RECOVERY_CONFIG,
  InstructionSlotRulesSchema,
  LLM_RELAY_PROVIDER_CONFIG_KEY,
  LlmPricingConfigSchema,
  LlmProviderRoutingConfigSchema,
  LlmRelayProviderConfigSchema,
  MEMORY_BAR_PROMPT_KEY,
  MEMORY_BAR_PROMPT_MAX_CHARS,
  MemoryBarPromptSchema,
  ModelCatalogSchema,
  NARRATIVE_PERSON_CONFIG_KEY,
  NarrativePersonConfigSchema,
  ReplyStyleOptionsConfigSchema,
  STATUS_MEMORY_MODEL_CONFIG_KEY,
  StatusMemoryModelConfigSchema,
  STORY_MEMORY_CONFIG_KEY,
  STORY_MEMORY_PROMPT_KEY,
  STORY_MEMORY_PROMPT_MAX_CHARS,
  StoryMemoryConfigSchema,
  StoryMemoryPromptSchema,
  WordCountTiersConfigSchema,
} from '@miniapp/shared';
import { DEFAULT_SYSTEM_INSTRUCTIONS } from './configDefaults';
import { SystemInstructionsSchema } from './configValidationSchemas';
import { defineManagedConfig } from './managedConfigTypes';

export const MODELS_AND_DIALOGUE_CONFIGS = [
  // ── 模型与计费 ──────────────────────────────────────────────────────────
  defineManagedConfig({
    key: 'llm_model_catalog',
    kind: 'json',
    schema: ModelCatalogSchema,
    label: '模型目录',
    description: '用户可选择的模型、档位与默认模型。免费聊天只走畅聊。',
    defaultValue: {
      default_model_id: 'gemini-flash-lite',
      tiers: [
        {
          tier: 'light',
          label: '轻量',
          color: '#4ade80',
          cost_hint: '适合日常对话',
          sort_order: 1,
          models: [
            {
              id: 'gemini-flash-lite',
              openrouter_model_id: 'google/gemini-3.1-flash-lite',
              display_name: 'Gemini Flash Lite',
              tagline: '适合日常角色对话，回复快、消耗低。',
              enabled: true,
              sort_order: 1,
            },
          ],
        },
      ],
    },
    menu: { group: 'models' },
  }),
  defineManagedConfig({
    key: CHAT_RECOVERY_CONFIG_KEY,
    kind: 'json',
    schema: ChatRecoveryConfigSchema,
    label: '出字后兜底',
    description:
      '回复开始出字后出问题时，擦掉已显示的内容（含思考过程），用首字兜底模型从头重写一次：中断（出字后连续若干毫秒没有新字，或流里报错）；拒答（正文前若干字命中词池，正文照常输出不压）。兜底不再兜底；救回来的正常扣费，没救回来的按中断免扣。供应商拒绝或内容过滤且涉及未成年人时系统固定不重写。每 30 秒内生效。没配或配错时两个开关都按关闭处理。',
    defaultValue: INITIAL_CHAT_RECOVERY_CONFIG,
    menu: { group: 'models', label: '出字后兜底' },
  }),
  defineManagedConfig({
    key: 'llm_provider_routing_config',
    kind: 'json',
    schema: LlmProviderRoutingConfigSchema,
    label: '模型供应商路由',
    description:
      '按「模型 × 供应商」控制路由，规则只作用于所填模型。OpenRouter：屏蔽写入 provider.ignore，优先写入 provider.order 并允许回落。Surplus（只管付费档）：只走 / 优先 / 屏蔽供应商、折扣底线与派单方式。',
    defaultValue: DEFAULT_LLM_PROVIDER_ROUTING_CONFIG,
    menu: { group: 'models' },
  }),
  defineManagedConfig({
    key: LLM_RELAY_PROVIDER_CONFIG_KEY,
    kind: 'json',
    schema: LlmRelayProviderConfigSchema,
    label: '中转平台额度与监控',
    description:
      'Packy / OneXModel 原生额度、已核验的换算依据与低余额监控。缺换算保留未知，默认不启用监控，不影响用户星尘报价。',
    defaultValue: DEFAULT_LLM_RELAY_PROVIDER_CONFIG,
    menu: { group: 'models' },
  }),
  defineManagedConfig({
    key: 'llm_pricing_config',
    kind: 'json',
    schema: LlmPricingConfigSchema,
    label: 'LLM 计费参数',
    description: '每次成功生成的固定扣费标准（轻量 / 标准 / 旗舰）。',
    defaultValue: {
      fixedDeduction: {
        light: 15,
        standard: 30,
        premium: 50,
      },
    },
    menu: { group: 'models' },
  }),
  defineManagedConfig({
    key: FREE_ZONE_CONFIG_KEY,
    kind: 'json',
    schema: FreeZoneConfigSchema,
    label: '畅聊（免费模型）',
    description:
      '对话页引擎面板最上方的「畅聊」栏目：总开关、福利期、使用范围、规则文字，以及候选池和自动上下架门槛。总开关只决定用户能不能看到；只要配了候选，后台每 30 分钟都会评估。门槛留空（null）表示这一项不检查。',
    defaultValue: DEFAULT_FREE_ZONE_CONFIG,
    menu: { group: 'models', label: '畅聊（免费模型）' },
  }),

  // ── 对话与回复 ──────────────────────────────────────────────────────────
  defineManagedConfig({
    key: 'choice_rules',
    kind: 'json',
    schema: InstructionSlotRulesSchema,
    label: '选项规则',
    description:
      '选项槽位的完整、简洁和关闭文案；机器标签格式由系统固定协议统一注入，三种模式可独立发布与回滚。',
    defaultValue: {
      on_first_two_turns:
        '本轮需要输出选项。提供三条具体且有区分度的下一步输入建议，不替用户决定行动，也不预演选择结果；严格遵守系统固定富文本协议。',
      on_later_turns:
        '本轮需要输出选项。简洁提供三条下一步输入建议，不替用户作决定；严格遵守系统固定富文本协议。',
      off: '本轮不输出选项，不得输出 [choice]、[/choice]、选项标题或占位内容。',
    },
    menu: { group: 'dialogue', view: 'platform_instructions' },
  }),
  defineManagedConfig({
    key: 'system_instructions',
    kind: 'text',
    schema: SystemInstructionsSchema,
    label: '主体模板',
    description:
      '自研引擎每轮注入的平台规则（markdown）。须含选项规则槽位 {{CHOICE_RULES}}、{{WORD_COUNT}} / {{USER_CUSTOM_INSTRUCTIONS}}；编辑与回滚均发布为新快照。',
    defaultValue: DEFAULT_SYSTEM_INSTRUCTIONS,
    menu: { group: 'dialogue', view: 'platform_instructions' },
  }),
  defineManagedConfig({
    key: 'reply_style_options',
    kind: 'json',
    schema: ReplyStyleOptionsConfigSchema,
    label: '回复风格',
    description:
      '管理回复偏好中的选项名称、说明、展示顺序与独立开关；沿用草稿、发布和回滚。英文占位符写进主体模板；用户开启的选项，规则内容替换对应占位符，未开启时替换为空。',
    defaultValue: { options: [] },
    menu: { group: 'dialogue', view: 'reply_style_options' },
  }),
  defineManagedConfig({
    key: DRIVE_MODE_OPTIONS_KEY,
    kind: 'json',
    schema: DriveModesConfigSchema,
    label: '剧情模式',
    description:
      '回复偏好最上方的「剧情模式」：用户选择剧情由谁推动。每档的名称和说明展示给用户；规则替换主体模板里的 {{DRIVE_RULES}}，模型每次只看到用户所选的一档，所以每档规则必须自成一体。未选择的用户使用默认档。',
    defaultValue: DEFAULT_DRIVE_MODES_CONFIG,
    menu: { group: 'dialogue', label: '剧情模式' },
  }),
  defineManagedConfig({
    key: NARRATIVE_PERSON_CONFIG_KEY,
    kind: 'json',
    schema: NarrativePersonConfigSchema,
    label: '叙述人称',
    description:
      '回复偏好里的「人称」：第一人称 / 第三人称，用户可以都不选（不选 = 不注入，与以前一样）。按钮名展示给用户；规则替换主体模板里的 {{PERSON_RULES}}，末尾提醒替换 {{PERSON_REMINDER}}，没选时两处都为空。规则里可用 {{user}} 指代玩家的名字（偏好里填的名字，没填用 TG 名）。停用某项后，选过它的用户视为没选。',
    defaultValue: DEFAULT_NARRATIVE_PERSON_CONFIG,
    menu: { group: 'dialogue', label: '叙述人称' },
  }),
  defineManagedConfig({
    key: 'pref_word_count_tiers',
    kind: 'json',
    schema: WordCountTiersConfigSchema,
    label: '回复长度档位',
    description:
      '生成偏好「回复长度」的档位表：可增删档位、改按钮文案与列布局；prompt_value 注入 {{WORD_COUNT}}。',
    defaultValue: DEFAULT_WORD_COUNT_TIERS_CONFIG,
    menu: { group: 'dialogue' },
  }),
  defineManagedConfig({
    key: STORY_MEMORY_CONFIG_KEY,
    kind: 'json',
    schema: StoryMemoryConfigSchema,
    label: '长期剧情记忆参数',
    description:
      '按正文字数（不含选项/状态栏，去掉空白）截断历史：超过高水位时退到低水位以下，最近「保底轮数」永不截断（至少 11，保证用户可编辑的最近 10 轮不会被压缩）。被截断的章节由后台模型压缩成前情档案并注入后续生成。超过高水位时先在后台压缩、记忆落地后再截断，窗口与记忆同一轮切换；压缩迟迟不成功时超过「高水位 + 高低水位落差的一半」才强制截断。关闭开关时停止生成与注入，直接截断。压缩模型与供应商顺序独立于聊天兜底配置。',
    defaultValue: DEFAULT_STORY_MEMORY_CONFIG,
    menu: { group: 'dialogue', label: '长期记忆参数' },
  }),
  defineManagedConfig({
    key: STORY_MEMORY_PROMPT_KEY,
    kind: 'text',
    maxTextChars: STORY_MEMORY_PROMPT_MAX_CHARS,
    schema: StoryMemoryPromptSchema,
    label: '长期剧情记忆 prompt',
    description:
      '后台压缩前情档案时使用的完整 prompt。必须包含 {{old_memory}}、{{new_history}}、{{recent_context}}、{{max_chars}}；可用 {{user_name}}、{{char_name}}。角色卡与开场白始终在聊天 prompt 最前面，不送进压缩。以「## 」开头的行是输出板块标题，系统据此校验输出是否齐全，说明性标题不要用「## 」。',
    defaultValue: DEFAULT_STORY_MEMORY_PROMPT,
    menu: { group: 'dialogue', label: '长期记忆 prompt' },
  }),
  defineManagedConfig({
    key: MEMORY_BAR_PROMPT_KEY,
    kind: 'text',
    maxTextChars: MEMORY_BAR_PROMPT_MAX_CHARS,
    schema: MemoryBarPromptSchema,
    label: '记忆栏 prompt',
    description:
      '右侧面板记忆栏（剧情记录）的记录规则：记什么、怎么记、内容上的限制（如未成年人相关）、玩家「记忆要求」怎么对待。每 3 轮检查和 VIP「立即更新」都读线上版本，发布后下一次检查生效。输出结构（JSON 字段与字数上限）由系统固定追加在后面，这里不用写。没有发布可用版本时记忆栏不更新。',
    defaultValue: '',
    menu: { group: 'dialogue', label: '记忆栏 prompt' },
  }),
  defineManagedConfig({
    key: STATUS_MEMORY_MODEL_CONFIG_KEY,
    kind: 'json',
    schema: StatusMemoryModelConfigSchema,
    label: '状态栏/记忆栏模型',
    description:
      '右侧面板状态栏、记忆栏的模型：状态栏首发走 Surplus（流式，4 秒内没出第一个字就转兜底）；兜底来源可选 Surplus / OpenRouter（fallback_provider，老配置没写按 OpenRouter），走 Surplus 时供应商设置跟畅聊兜底一致；记忆栏首发可单独配（memory_primary_model），不配就和状态栏首发一样。这里只换模型名和来源，通道和参数由系统固定；每次更新现读线上版本，发布后下一次更新生效。没配或配错时用默认的 Gemini 3 Flash + Surplus DeepSeek V4.1 Flash 1017。不影响正文回复的首字兜底。',
    defaultValue: DEFAULT_STATUS_MEMORY_MODEL_CONFIG,
    menu: { group: 'dialogue', label: '状态栏/记忆栏模型' },
  }),
] as const;
