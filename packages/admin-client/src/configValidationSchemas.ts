import {
  CatalogSurplusFallbackSchema,
  DEFAULT_FALLBACK_TOKEN_TIMEOUT_MS,
  DEFAULT_FIRST_TOKEN_DEADLINE_MS,
  FIRST_TOKEN_FALLBACK_MODEL_ID,
  LlmKeySlotSchema,
  LlmModelProviderSchema,
  normalizeCatalogModelInput,
} from '@miniapp/shared';
import { z } from 'zod';

export const nonnegativeIntegerConfigSchema = z.number().int().nonnegative();

// 状态栏、记忆栏不再由正文模型输出：模板里只有选项一个规则槽位。
const REQUIRED_INSTRUCTION_PLACEHOLDERS = [
  '{{CHOICE_RULES}}',
  '{{WORD_COUNT}}',
  '{{USER_CUSTOM_INSTRUCTIONS}}',
] as const;

export const SystemInstructionsSchema = z
  .string()
  .trim()
  .min(1, '平台规则不能为空')
  .superRefine((value, ctx) => {
    for (const placeholder of REQUIRED_INSTRUCTION_PLACEHOLDERS) {
      if (!value.includes(placeholder)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `缺少占位符 ${placeholder}`,
        });
      }
    }
  });

const EditableModelCatalogModelSchema = z.preprocess(
  normalizeCatalogModelInput,
  z.object({
    id: z.string(),
    provider: LlmModelProviderSchema,
    provider_model_id: z.string(),
    openrouter_model_id: z.string(),
    display_name: z.string(),
    tagline: z.string(),
    first_token_timeout_ms: z.number().default(4000),
    // 以下几项不写进去会被 zod 剥掉：后台或 CLI 下次改目录就会悄悄丢掉
    first_token_deadline_ms: z.number().optional(),
    key_slot: LlmKeySlotSchema.optional(),
    key_slot_buckets: z.array(LlmKeySlotSchema).optional(),
    thinking_default_off: z.boolean().optional(),
    surplus_fallback: CatalogSurplusFallbackSchema.optional(),
    enabled: z.boolean(),
    sort_order: z.number().int().nonnegative(),
  })
);

const EditableModelCatalogTierSchema = z.object({
  tier: z.enum(['light', 'standard', 'premium']),
  label: z.string(),
  color: z.string(),
  cost_hint: z.string(),
  sort_order: z.number().int().nonnegative(),
  models: z.array(EditableModelCatalogModelSchema),
});

/** 模型目录「免费畅聊」板块：编辑中允许空值，保存时由 shared 的严格 schema 校验 */
const EditableCatalogFreeZoneModelSchema = z.object({
  id: z.string(),
  provider: LlmModelProviderSchema,
  provider_model_id: z.string(),
  display_name: z.string(),
  tagline: z.string().default(''),
  family: z.string().default(''),
  benchmark_tier: z.enum(['light', 'standard', 'premium']).default('standard'),
  first_token_timeout_ms: z.number().default(4000),
  first_token_deadline_ms: z.number().optional(),
  key_slot: LlmKeySlotSchema.optional(),
  key_slot_buckets: z.array(LlmKeySlotSchema).optional(),
  turns_per_24h: z.number().nullable().default(null),
  enabled: z.boolean().default(true),
});

export const EditableModelCatalogSchema = z.object({
  fallback_provider_routes: z
    .array(
      z.object({
        model_id: z.string(),
        preferred_providers: z.tuple([z.string(), z.string()]),
      })
    )
    .optional(),
  fallback_model_id: z.string().default(FIRST_TOKEN_FALLBACK_MODEL_ID),
  first_token_deadline_ms: z.number().default(DEFAULT_FIRST_TOKEN_DEADLINE_MS),
  fallback_timeout_ms: z.number().default(DEFAULT_FALLBACK_TOKEN_TIMEOUT_MS),
  first_token_timeout_rate_target: z.number().default(0.01),
  default_model_id: z.string(),
  tiers: z.array(EditableModelCatalogTierSchema),
  // 漏了这一项时 zod 会把整块丢掉：编辑器每次渲染都按解析结果显示，新加的免费模型会立刻消失
  free_zone_models: z.array(EditableCatalogFreeZoneModelSchema).default([]),
});

// 仅验证编辑结构，允许清空、重复 ID 等中间态；保存仍使用 shared 的严格 schema。
export const EditableImagePlazaTagConfigSchema = z.array(
  z.object({
    id: z.string(),
    label: z.string(),
    enabled: z.boolean(),
    sort_order: z.number(),
    group_id: z.string().optional(),
    group_label: z.string().optional(),
    group_sort_order: z.number().optional(),
    group_layout: z.enum(['chips', 'grid']).optional(),
  })
);

/**
 * 裂变邀请 config 的 zod 口径与数据库校验函数（admin.validate_invite_reward_rules /
 * validate_invite_center_config）保持一致：前端先给可读报错，DB 校验做最终兜底。
 * 2026-12-10 起拉新送邀请人免费畅聊：每条规则配天数，不再有星尘金额与累计上限。
 */
export const INVITE_REWARD_EDITABLE_RULE_KEYS = [
  'invitee_chat_rounds',
  'invitee_first_paid',
] as const;

export const InviteRewardRuleSchema = z
  .object({
    rule_key: z.enum(INVITE_REWARD_EDITABLE_RULE_KEYS),
    enabled: z.boolean(),
    free_chat_days: z
      .number()
      .int('畅聊天数必须是整数')
      .min(1, '畅聊天数最少 1 天')
      .max(30, '畅聊天数最多 30 天'),
    threshold_rounds: z
      .number()
      .int('达标轮数必须是整数')
      .min(1, '达标轮数最小值为 1')
      .max(99, '达标轮数最大值为 99')
      .optional(),
  })
  .strict();

export const InviteRewardRulesSchema = z
  .object({ rules: z.array(InviteRewardRuleSchema).min(1).max(2) })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (const rule of value.rules) {
      if (seen.has(rule.rule_key)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `rule_key 重复：${rule.rule_key}` });
      }
      seen.add(rule.rule_key);
      if (rule.threshold_rounds !== undefined && rule.rule_key !== 'invitee_chat_rounds') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '只有聊天轮数规则能设达标轮数' });
      }
    }
  });

export type InviteRewardRulesConfig = z.infer<typeof InviteRewardRulesSchema>;

/** rule_key → 运营台展示名；未收录的 key 各处回落展示原始 rule_key。 */
export const INVITE_RULE_KEY_LABELS: Record<string, string> = {
  invitee_registered: '被邀请人完成注册（已停用）',
  invitee_chat_rounds: '新人聊满轮数',
  invitee_first_paid: '新人首次付费',
};

export const InviteCenterConfigSchema = z.object({
  // 允许空串：海报未发布时 C 端降级隐藏。
  poster_url: z.string(),
  copy_templates: z
    .array(
      z.string().refine((template) => {
        const trimmed = template.trim();
        return trimmed.length >= 1 && trimmed.length <= 1000;
      }, '每条文案不能为空且不超过 1000 字')
    )
    .min(1, '文案库至少保留 1 条文案'),
});

export type InviteCenterConfig = z.infer<typeof InviteCenterConfigSchema>;

export const InviteEntryEnabledSchema = z.boolean();

/** Keep incomplete rows intact while operators are typing; validate on save. */
export const EditableReplyStyleOptionsConfigSchema = z
  .object({
    options: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          description: z.string(),
          marker: z.string(),
          rules: z.string(),
          enabled: z.boolean(),
        })
        .strict()
    ),
  })
  .strict();
