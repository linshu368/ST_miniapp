import { z } from 'zod';
import { LobbyRotationConfigSchema } from './lobby-recommendation';

/** 权重和必须为 1。浮点相加会有尾差，用容差判定而不是 === 1 */
const WEIGHT_SUM_TOLERANCE = 1e-6;

export const QUALIFIED_V2_QUALITY_VERSION = 'qualified-v2';

export const MetricAnchorSchema = z
  .object({
    low: z.number().min(0).max(1),
    high: z.number().min(0).max(1),
    prior_strength: z.number().min(0.1).max(100000),
  })
  .refine((v) => v.low < v.high, {
    message: 'anchor low must be strictly less than high',
    path: ['low'],
  });

export type MetricAnchor = z.infer<typeof MetricAnchorSchema>;

export const LobbyQualityV2AnchorsSchema = z.object({
  exposure_open: MetricAnchorSchema,
  room_open: MetricAnchorSchema,
  survive_5: MetricAnchorSchema,
  deep_20: MetricAnchorSchema,
  log_depth: MetricAnchorSchema,
  return_7d: MetricAnchorSchema,
  favorite: MetricAnchorSchema,
  stardust: MetricAnchorSchema,
});

export type LobbyQualityV2Anchors = z.infer<typeof LobbyQualityV2AnchorsSchema>;

export const LobbyQualityV2ConfigSchema = z
  .object({
    anchor_version: z.string().trim().min(1).max(64),
    window_days: z.number().int().min(14).max(365),
    half_life_days: z.number().min(7).max(365),
    prior_version_weight: z.number().min(0.1).max(1),
    log_turn_cap: z.number().int().min(20).max(1000),
    return_observation_days: z.number().int().min(2).max(30),
    stardust_min_charged_turns: z.number().int().min(1).max(50),
    min_effective_users: z.number().min(1).max(10000),
    attraction_weight: z.number().min(0).max(1),
    depth_weight: z.number().min(0).max(1),
    value_weight: z.number().min(0).max(1),
    elimination_min_n_eff: z.number().min(1).max(10000),
    elimination_median_score: z.number().min(1).max(99),
    elimination_min_below_prob: z.number().min(0.5).max(0.999),
    niche_protect_depth_score: z.number().min(0).max(100),
    unattended_min_exposure_n_eff: z.number().min(10).max(100000),
    unattended_max_open_rate_upper90: z.number().min(0.0001).max(0.5),
    anchors: LobbyQualityV2AnchorsSchema,
  })
  .superRefine((v, ctx) => {
    const sum = v.attraction_weight + v.depth_weight + v.value_weight;
    if (Math.abs(sum - 1) > WEIGHT_SUM_TOLERANCE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `attraction_weight + depth_weight + value_weight must equal 1 (got ${sum})`,
        path: ['attraction_weight'],
      });
    }
  });

export type LobbyQualityV2Config = z.infer<typeof LobbyQualityV2ConfigSchema>;

/**
 * 2026-12-10 线上 1,009 张公开卡老用户证据标定后冻结的固定物理标尺。
 * 只在人工季度复盘校准时才升 anchor_version，保证跨周分数含义恒定。
 */
export const DEFAULT_LOBBY_QUALITY_V2_CONFIG: LobbyQualityV2Config = {
  anchor_version: '2026-12-10-v2',
  window_days: 90,
  half_life_days: 45,
  prior_version_weight: 0.5,
  log_turn_cap: 120,
  return_observation_days: 7,
  stardust_min_charged_turns: 3,
  min_effective_users: 8,
  attraction_weight: 0.2,
  depth_weight: 0.55,
  value_weight: 0.25,
  elimination_min_n_eff: 8,
  elimination_median_score: 45,
  elimination_min_below_prob: 0.85,
  niche_protect_depth_score: 60,
  unattended_min_exposure_n_eff: 150,
  unattended_max_open_rate_upper90: 0.01,
  anchors: {
    exposure_open: { low: 0.0251, high: 0.0516, prior_strength: 100 },
    room_open: { low: 0.669, high: 0.8439, prior_strength: 10 },
    survive_5: { low: 0.5333, high: 0.7277, prior_strength: 10 },
    deep_20: { low: 0.1528, high: 0.3333, prior_strength: 10 },
    log_depth: { low: 0.4097, high: 0.5121, prior_strength: 10 },
    return_7d: { low: 0.1264, high: 0.24, prior_strength: 10 },
    favorite: { low: 0.0788, high: 0.1867, prior_strength: 10 },
    stardust: { low: 0.2724, high: 0.4789, prior_strength: 10 },
  },
};

export const LobbyRankingParamsSchema = z
  .object({
    /** Personal rotation is independent from the daily global quality calculation. */
    rotation: LobbyRotationConfigSchema.optional(),
    /** Quality score v2 frozen-anchor configuration; defaults when absent in legacy stored configs. */
    quality_v2: LobbyQualityV2ConfigSchema.optional(),
    window_days: z.number().int().min(1).max(365),
    turn_cap: z.number().int().min(1).max(1000),
    session_gap_minutes: z.number().int().min(1).max(1440),
    return_window_hours: z.number().int().min(1).max(720),
    first_touch_lookback_days: z.number().int().min(1).max(3650).nullable(),
    d30_weight: z.number().min(0).max(1),
    r48_weight: z.number().min(0).max(1),
    d30_prior_weight: z.number().min(0).max(100000),
    min_users: z.number().int().min(1).max(1000000),
    r48_full_trust_sample: z.number().int().min(1).max(1000000),
    neutral_norm: z.number().min(0).max(1),
    norm_percentile_low: z.number().min(0).max(1),
    norm_percentile_high: z.number().min(0).max(1),
  })
  .superRefine((value, ctx) => {
    const weightSum = value.d30_weight + value.r48_weight;
    if (Math.abs(weightSum - 1) > WEIGHT_SUM_TOLERANCE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `d30_weight + r48_weight must equal 1 (got ${weightSum})`,
        path: ['d30_weight'],
      });
    }

    if (value.norm_percentile_low >= value.norm_percentile_high) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'norm_percentile_low must be strictly less than norm_percentile_high',
        path: ['norm_percentile_low'],
      });
    }
  });

export type LobbyRankingParams = z.infer<typeof LobbyRankingParamsSchema>;

export const DEFAULT_LOBBY_RANKING_PARAMS: LobbyRankingParams = {
  window_days: 80,
  turn_cap: 30,
  session_gap_minutes: 30,
  return_window_hours: 48,
  first_touch_lookback_days: null,
  d30_weight: 0.75,
  r48_weight: 0.25,
  d30_prior_weight: 20,
  min_users: 20,
  r48_full_trust_sample: 40,
  neutral_norm: 0.5,
  norm_percentile_low: 0.1,
  norm_percentile_high: 0.9,
};

export function resolveQualityV2Config(params?: LobbyRankingParams): LobbyQualityV2Config {
  return params?.quality_v2 ?? DEFAULT_LOBBY_QUALITY_V2_CONFIG;
}

export const EditableLobbyRankingParamsSchema = z.object({
  rotation: LobbyRotationConfigSchema.optional(),
  quality_v2: LobbyQualityV2ConfigSchema.optional(),
  window_days: z.number(),
  turn_cap: z.number(),
  session_gap_minutes: z.number(),
  return_window_hours: z.number(),
  first_touch_lookback_days: z.number().nullable(),
  d30_weight: z.number(),
  r48_weight: z.number(),
  d30_prior_weight: z.number(),
  min_users: z.number(),
  r48_full_trust_sample: z.number(),
  neutral_norm: z.number(),
  norm_percentile_low: z.number(),
  norm_percentile_high: z.number(),
});
