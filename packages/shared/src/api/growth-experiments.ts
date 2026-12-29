/**
 * 通用增长 A/B 实验托管配置契约（app_core.runtime_config['growth_experiments']）。
 *
 * 设计原则：
 * - 底子长期复用：任何新实验只需要新增一个 experiment_key 条目，无需改 schema、DB 校验函数或后台结构；
 * - 业务逻辑与底子解耦：单次实验的参数 schema（例如 TrialHoursExperimentParamsSchema）独立声明，
 *   实验结束后可直接删除，不影响底子。
 */
import { z } from 'zod';

export const GROWTH_EXPERIMENTS_CONFIG_KEY = 'growth_experiments';

export const EXPERIMENT_VARIANTS = ['control', 'treatment'] as const;
export type ExperimentVariant = (typeof EXPERIMENT_VARIANTS)[number];

export const ExperimentKeySchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{1,63}$/, '实验 key 需为 2–64 位小写字母、数字、下划线或连字符');

export const ExperimentVariantSchema = z.enum(EXPERIMENT_VARIANTS);

/** 从 experiment_key 前缀（stage2- / stage3- / stage4-）提取可读阶段标签，供运营后台展示。 */
export function resolveExperimentStageLabel(
  experimentKey: string
): '阶段2' | '阶段3' | '阶段4' | null {
  const match = /^stage([234])[-_]/.exec(experimentKey);
  if (!match) return null;
  return `阶段${match[1]}` as '阶段2' | '阶段3' | '阶段4';
}

const ParamsRecordSchema = z.record(z.string(), z.unknown());

export const GrowthExperimentRuleSchema = z
  .object({
    /** 紧急总开关；false 时所有人回退默认逻辑（优先级高于已冻结分组） */
    enabled: z.boolean(),
    /** ISO-8601 时间戳；仅 created_at >= eligible_since 的新用户入组，null 表示不限 */
    eligible_since: z
      .string()
      .trim()
      .min(1)
      .refine((v) => Number.isFinite(Date.parse(v)), 'eligible_since 必须是合法 ISO 时间戳')
      .nullable(),
    /** treatment 流量万分比（0–10000，5000 = 50% / 50%） */
    split_bps: z.number().int().min(0).max(10_000),
    /** 分桶哈希盐值，改 salt 可重新洗牌 */
    salt: z.string().trim().min(1, 'salt 不能为空').max(32, 'salt 最多 32 字符'),
    /** 测试白名单（user_id -> variant）；命中不落 experiment_assignments，不污染看数 */
    overrides: z
      .record(z.string().min(1), ExperimentVariantSchema)
      .refine((obj) => Object.keys(obj).length <= 100, '白名单最多 100 条'),
    params: z
      .object({
        control: ParamsRecordSchema,
        treatment: ParamsRecordSchema,
      })
      .strict(),
  })
  .strict();

export type GrowthExperimentRule = z.infer<typeof GrowthExperimentRuleSchema>;

export const GrowthExperimentsConfigSchema = z
  .record(ExperimentKeySchema, GrowthExperimentRuleSchema)
  .refine((obj) => Object.keys(obj).length <= 50, '最多同时保留 50 条实验配置');

export type GrowthExperimentsConfig = z.infer<typeof GrowthExperimentsConfigSchema>;

// ============================================================================
// 畅聊默认模型：新用户试用期没有自选模型时默认进这个畅聊模型
// ============================================================================
export const DEFAULT_FREE_ZONE_MODEL_ID = 'free-deepseek-v4-1-flash-1017';

// ============================================================================
// 2026-12-11-trial-24h：新用户畅聊试用时长对比实验
// ============================================================================
/** 2026-12-11 阶段 3 非劣效实验：新用户畅聊试用 36h vs 24h */
export const EXP_TRIAL_HOURS_20261211_KEY = '2026-12-11-trial-24h';

export const TrialHoursExperimentParamsSchema = z.object({
  trial_hours: z.number().int().min(1).max(720).optional(),
});

export type TrialHoursExperimentParams = z.infer<typeof TrialHoursExperimentParamsSchema>;

// ============================================================================
// 2026-12-07-first-recharge：新人首充破冰包实验（¥6.80 = 1,000 星尘，限购 1 次，7 天有效）
// ============================================================================
export const EXP_FIRST_RECHARGE_20261207_KEY = '2026-12-07-first-recharge';

export const FirstRechargeExperimentParamsSchema = z.object({
  enabled: z.boolean().optional(),
  plan_id: z.string().trim().min(1).max(64).optional(),
  price_cents: z.number().int().min(100).max(100_000).optional(),
  original_price_cents: z.number().int().min(100).max(200_000).optional(),
  credits_amount: z.number().int().min(1).max(1_000_000).optional(),
  bonus_credits: z.number().int().min(0).max(1_000_000).optional(),
  valid_days: z.number().int().min(1).max(30).optional(),
});

export type FirstRechargeExperimentParams = z.infer<typeof FirstRechargeExperimentParamsSchema>;

// ============================================================================
// 2026-12-10-premium-first5（全量 5 轮基线）& 2026-12-29-premium-first20（5 轮 vs 20 轮）
// ============================================================================
export const EXP_PREMIUM_FIRST5_20261210_KEY = '2026-12-10-premium-first5';
export const EXP_PREMIUM_FIRST5_CANDIDATE_ID = 'exp-premium-first5';

export const EXP_PREMIUM_FIRST20_20261229_KEY = '2026-12-29-premium-first20';
export const EXP_PREMIUM_FIRST20_CANDIDATE_ID = 'exp-premium-first20';

export const PremiumFirst5ExperimentParamsSchema = z.object({
  enabled: z.boolean().optional(),
  max_turns: z.number().int().min(1).max(30).optional(),
  paid_model_id: z.string().trim().min(1).max(120).optional(),
});

export type PremiumFirst5ExperimentParams = z.infer<typeof PremiumFirst5ExperimentParamsSchema>;

// ============================================================================
// 2026-12-29-direct-room：阶段 2 新用户首次打开跳过广场，直接进入高转化角色卡对话页
// ============================================================================
export const EXP_DIRECT_ROOM_20261229_KEY = '2026-12-29-direct-room';

export const DirectRoomExperimentParamsSchema = z.object({
  enabled: z.boolean().optional(),
  /** 落地卡池（1–5 张）：按用户 ID 确定性分配，来自 head-cards 22 天赛马的高转化卡 */
  character_ids: z.array(z.string().uuid()).min(1).max(5).optional(),
});

export type DirectRoomExperimentParams = z.infer<typeof DirectRoomExperimentParamsSchema>;

// ============================================================================
// 2026-12-10-bot-silence-recall：阶段 3 Bot 沉默召回实验（5–29 轮沉默 ≥4h）
// ============================================================================
export const EXP_BOT_SILENCE_RECALL_20261210_KEY = '2026-12-10-bot-silence-recall';

export const BotSilenceRecallExperimentParamsSchema = z.object({
  enabled: z.boolean().optional(),
  min_rounds: z.number().int().min(1).max(29).optional(),
  max_rounds: z.number().int().min(5).max(50).optional(),
  min_silence_hours: z.number().min(1).max(48).optional(),
  max_account_age_hours: z.number().int().min(12).max(72).optional(),
  /** 免打扰起始分钟（Asia/Shanghai，0–1439；默认 30 即 00:30） */
  quiet_start_minute_cn: z.number().int().min(0).max(1439).optional(),
  /** 免打扰结束分钟（Asia/Shanghai，0–1439；默认 510 即 08:30） */
  quiet_end_minute_cn: z.number().int().min(0).max(1439).optional(),
  max_sends_per_run: z.number().int().min(1).max(200).optional(),
});

export type BotSilenceRecallExperimentParams = z.infer<
  typeof BotSilenceRecallExperimentParamsSchema
>;

// ============================================================================
// stage3-2026-12-29-exit-card-relay：阶段 3 首卡退出轻换卡接力实验
// ============================================================================
export const EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY = 'stage3-2026-12-29-exit-card-relay';

export const DEFAULT_EXIT_CARD_RELAY_CHARACTER_IDS = [
  '3adb9ee5-8380-4b19-ad2e-f73ae23df60a',
  '73deb475-142f-415e-8fe7-0c53b64a51b9',
  'e324e65f-9f56-4e55-a17d-bc57566d9879',
  '3881336f-d409-4aba-bf41-e98be0d1e752',
] as const;

export const ExitCardRelayExperimentParamsSchema = z.object({
  enabled: z.boolean().optional(),
  min_turns: z.number().int().min(1).max(25).optional(),
  max_turns: z.number().int().min(3).max(40).optional(),
  display_count: z.number().int().min(1).max(4).optional(),
  character_ids: z.array(z.string().uuid()).min(1).max(12).optional(),
});

export type ExitCardRelayExperimentParams = z.infer<typeof ExitCardRelayExperimentParamsSchema>;

// ============================================================================
// 持久 A/B 赛道（零代码切轮次）：新用户首屏角色卡组合赛马（Champion vs Challenger）
// ============================================================================
export const NEW_USER_HEAD_CARDS_TRACK = 'new_user_head_cards' as const;

export const NewUserHeadCardsExperimentParamsSchema = z.object({
  /** 持久赛道标识；后端自动发现当前 enabled=true 且带此标识的日期实验 key */
  track: z.literal(NEW_USER_HEAD_CARDS_TRACK),
  /** 组合可读标签（如 native_top6 / diverse_r1），用于日志与复盘追踪 */
  slate_label: z.string().trim().min(1).max(64).optional(),
  /** 有序前置角色卡 ID（最多 12 张），未占满位置由原保护质量排序去重补齐 */
  pinned_character_ids: z.array(z.string().trim().min(1).max(128)).max(12).optional(),
  /** 按 1-based 坑位（"1".."12"）精确替换，被替换卡顺延不丢失 */
  slot_overrides: z
    .record(z.string().regex(/^([1-9]|1[0-2])$/), z.string().trim().min(1).max(128))
    .optional(),
  /** 从新用户前 12 位中移出的角色 ID（顺延到头部之后，不隐藏目录） */
  exclude_character_ids: z.array(z.string().trim().min(1).max(128)).max(30).optional(),
});

export type NewUserHeadCardsExperimentParams = z.infer<
  typeof NewUserHeadCardsExperimentParamsSchema
>;

// ============================================================================
// stage4-2026-12-29-in-chat-checkout：第4阶段 聊天室内原位一键续聊抽屉实验
// ============================================================================
export const EXP_STAGE4_IN_CHAT_CHECKOUT_20261229_KEY = 'stage4-2026-12-29-in-chat-checkout';

export const InChatCheckoutExperimentParamsSchema = z.object({
  enabled: z.boolean().optional(),
});

export type InChatCheckoutExperimentParams = z.infer<typeof InChatCheckoutExperimentParamsSchema>;

/** 运营平台新建这项配置时的初始模板（默认关闭，发布开启前零影响）。 */
export const INITIAL_GROWTH_EXPERIMENTS_CONFIG: GrowthExperimentsConfig = {
  [EXP_TRIAL_HOURS_20261211_KEY]: {
    enabled: false,
    eligible_since: null,
    split_bps: 5000,
    salt: 'v1',
    overrides: {},
    params: {
      control: {
        trial_hours: 36,
      },
      treatment: {
        trial_hours: 24,
      },
    },
  },
  [EXP_FIRST_RECHARGE_20261207_KEY]: {
    enabled: false,
    eligible_since: null,
    split_bps: 5000,
    salt: 'v1',
    overrides: {},
    params: {
      control: {
        enabled: false,
      },
      treatment: {
        enabled: true,
        plan_id: 'first-recharge-680',
        price_cents: 680,
        original_price_cents: 1000,
        credits_amount: 680,
        bonus_credits: 320,
        valid_days: 7,
      },
    },
  },
  [EXP_PREMIUM_FIRST5_20261210_KEY]: {
    enabled: false,
    eligible_since: null,
    split_bps: 5000,
    salt: 'v1',
    overrides: {},
    params: {
      control: {
        enabled: false,
      },
      treatment: {
        enabled: true,
        max_turns: 5,
        paid_model_id: 'model-1795058193548-6',
      },
    },
  },
  [EXP_PREMIUM_FIRST20_20261229_KEY]: {
    enabled: false,
    eligible_since: null,
    split_bps: 5000,
    salt: 'v1',
    overrides: {},
    params: {
      control: {
        enabled: true,
        max_turns: 5,
        paid_model_id: 'model-1795058193548-6',
      },
      treatment: {
        enabled: true,
        max_turns: 20,
        paid_model_id: 'model-1795058193548-6',
      },
    },
  },
  [EXP_DIRECT_ROOM_20261229_KEY]: {
    enabled: false,
    eligible_since: null,
    split_bps: 5000,
    salt: 'v1',
    overrides: {},
    params: {
      control: {
        enabled: false,
      },
      treatment: {
        enabled: true,
        character_ids: [
          '73deb475-142f-415e-8fe7-0c53b64a51b9',
          '62662313-6475-47f5-b30f-229a9995d772',
          '774e928c-ac8d-42d0-9fc2-d1bba6bae301',
        ],
      },
    },
  },
  [EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY]: {
    enabled: false,
    eligible_since: null,
    split_bps: 5000,
    salt: 'v1',
    overrides: {},
    params: {
      control: {
        enabled: false,
      },
      treatment: {
        enabled: true,
        min_turns: 3,
        max_turns: 25,
        display_count: 3,
        character_ids: [...DEFAULT_EXIT_CARD_RELAY_CHARACTER_IDS],
      },
    },
  },
  [EXP_STAGE4_IN_CHAT_CHECKOUT_20261229_KEY]: {
    enabled: false,
    eligible_since: null,
    split_bps: 5000,
    salt: 'v1',
    overrides: {},
    params: {
      control: {
        enabled: false,
      },
      treatment: {
        enabled: true,
      },
    },
  },
};
