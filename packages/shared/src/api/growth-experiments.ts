/**
 * 通用增长 A/B 实验托管配置契约（app_core.runtime_config['growth_experiments']）。
 *
 * 设计原则：
 * - 底子长期复用：任何新实验只需要新增一个 experiment_key 条目，无需改 schema、DB 校验函数或后台结构；
 * - 业务逻辑与底子解耦：单次实验的参数 schema（例如实验一 NewUserBonusExperimentParamsSchema）独立声明，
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
// 实验一（一次性业务配置，跑完可移除）：新用户注册赠币 & 新手签到收薄
// ============================================================================
export const EXP_NEW_USER_BONUS_KEY = 'exp_new_user_bonus';

export const NewUserBonusExperimentParamsSchema = z.object({
  signup_bonus_credits: z.number().int().min(1).max(100_000).optional(),
  checkin_new_user_credits: z.number().int().min(1).max(100_000).optional(),
});

export type NewUserBonusExperimentParams = z.infer<typeof NewUserBonusExperimentParamsSchema>;

// ============================================================================
// 畅聊默认模型基准与实验配置：新用户 36h 试用期全量默认进畅聊 + 2026-12-03 模型对比实验
// ============================================================================
/** 全量新用户畅聊试用期默认基准模型（2026-12-03 模型对比实验 DeepSeek 方向全面胜出并推全） */
export const DEFAULT_FREE_ZONE_MODEL_ID = 'free-deepseek-v4-1-flash-1017';

/** @deprecated 2026-11-30 畅聊全量实验已得出结论并归档，保留常量供历史脚本引用 */
export const EXP_DEFAULT_FREE_ZONE_KEY = 'exp_default_free_zone';

/** 2026-12-03 畅聊默认模型对比实验（Gemini 3 Flash Preview vs DeepSeek V4.1 Flash 1017） */
export const EXP_FREE_ZONE_MODEL_20261203_KEY = '2026-12-03';

export const DefaultFreeZoneExperimentParamsSchema = z.object({
  default_free_model_id: z.string().trim().min(1).max(120).optional(),
});

export type DefaultFreeZoneExperimentParams = z.infer<typeof DefaultFreeZoneExperimentParamsSchema>;

// ============================================================================
// 2026-12-03-trial-72h（已收口）& 2026-12-11-trial-24h：新用户畅聊试用时长对比实验
// ============================================================================
/** @deprecated 2026-12-11 已收口下线（72h 对 72h 沉浸率无显著提升且建单偏负，恢复 36h） */
export const EXP_TRIAL_HOURS_20261203_KEY = '2026-12-03-trial-72h';

/** 2026-12-11 阶段 3 非劣效实验：新用户畅聊试用 36h vs 24h */
export const EXP_TRIAL_HOURS_20261211_KEY = '2026-12-11-trial-24h';

export const TrialHoursExperimentParamsSchema = z.object({
  trial_hours: z.number().int().min(1).max(720).optional(),
});

export type TrialHoursExperimentParams = z.infer<typeof TrialHoursExperimentParamsSchema>;

// ============================================================================
// 2026-12-07-starter-chips：全量对话破冰词，对比前 3 轮 vs 前 10 轮（取消 1B 大厅 3 卡横条）
// ============================================================================
/** @deprecated 2026-12-03 1A+1B 组合实验已拆解归档（1B 显著拉低进房率，1A 显著提升破冰率） */
export const EXP_FIRST_CHAT_20261203_KEY = '2026-12-03-first-chat';

export const EXP_STARTER_CHIPS_20261207_KEY = '2026-12-07-starter-chips';

export const FirstChatExperimentParamsSchema = z.object({
  mode: z.enum(['baseline', 'icebreaker']).optional(),
  max_starter_turns: z.number().int().min(1).max(20).optional(),
  quick_card_count: z.number().int().min(0).max(6).optional(),
});

export type FirstChatExperimentParams = z.infer<typeof FirstChatExperimentParamsSchema>;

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
// 2026-12-10-premium-first5：新用户前 5 轮静默升级强模型（Gemini 3 Flash vs 免费 DeepSeek）
// ============================================================================
export const EXP_PREMIUM_FIRST5_20261210_KEY = '2026-12-10-premium-first5';
export const EXP_PREMIUM_FIRST5_CANDIDATE_ID = 'exp-premium-first5';

export const PremiumFirst5ExperimentParamsSchema = z.object({
  enabled: z.boolean().optional(),
  max_turns: z.number().int().min(1).max(20).optional(),
  paid_model_id: z.string().trim().min(1).max(120).optional(),
});

export type PremiumFirst5ExperimentParams = z.infer<typeof PremiumFirst5ExperimentParamsSchema>;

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

/** 运营平台新建这项配置时的初始模板（默认关闭，发布开启前零影响）。 */
export const INITIAL_GROWTH_EXPERIMENTS_CONFIG: GrowthExperimentsConfig = {
  [EXP_NEW_USER_BONUS_KEY]: {
    enabled: false,
    eligible_since: null,
    split_bps: 5000,
    salt: 'v1',
    overrides: {},
    params: {
      control: {
        signup_bonus_credits: 200,
        checkin_new_user_credits: 60,
      },
      treatment: {
        signup_bonus_credits: 60,
        checkin_new_user_credits: 20,
      },
    },
  },
  [EXP_FREE_ZONE_MODEL_20261203_KEY]: {
    enabled: false,
    eligible_since: null,
    split_bps: 5000,
    salt: 'v1',
    overrides: {},
    params: {
      control: {
        default_free_model_id: 'free-gemini-3-flash-preview',
      },
      treatment: {
        default_free_model_id: 'free-deepseek-v4-1-flash-1017',
      },
    },
  },
  [EXP_TRIAL_HOURS_20261203_KEY]: {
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
        trial_hours: 72,
      },
    },
  },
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
  [EXP_FIRST_CHAT_20261203_KEY]: {
    enabled: false,
    eligible_since: null,
    split_bps: 5000,
    salt: 'v1',
    overrides: {},
    params: {
      control: {
        mode: 'baseline',
      },
      treatment: {
        mode: 'icebreaker',
        max_starter_turns: 3,
        quick_card_count: 3,
      },
    },
  },
  [EXP_STARTER_CHIPS_20261207_KEY]: {
    enabled: false,
    eligible_since: null,
    split_bps: 5000,
    salt: 'v1',
    overrides: {},
    params: {
      control: {
        mode: 'icebreaker',
        max_starter_turns: 3,
        quick_card_count: 0,
      },
      treatment: {
        mode: 'icebreaker',
        max_starter_turns: 10,
        quick_card_count: 0,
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
};
