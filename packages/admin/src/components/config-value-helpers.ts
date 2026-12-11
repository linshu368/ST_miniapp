import {
  DEFAULT_PAYMENT_CHANNELS_CONFIG,
  DEFAULT_WORD_COUNT_TIERS_CONFIG,
  type BioLinkConfig,
  type PaymentPlan,
  type PaymentPlansConfig,
  type WordCountTiersConfig,
} from '@miniapp/shared';
import {
  DEFAULT_BIO_LINK_CONFIG,
  DEFAULT_INVITE_CENTER_CONFIG,
  DEFAULT_INVITE_REWARD_RULES,
  INVITE_REWARD_EDITABLE_RULE_KEYS,
  type InviteCenterConfig,
  type InviteRewardRulesConfig,
} from '@miniapp/admin-client';

export function asWordCountTiersConfig(value: unknown): WordCountTiersConfig {
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Array.isArray((value as WordCountTiersConfig).tiers)
  ) {
    const record = value as WordCountTiersConfig;
    return {
      tiers: record.tiers,
      default_tier_id: record.default_tier_id || DEFAULT_WORD_COUNT_TIERS_CONFIG.default_tier_id,
      layout: {
        columns:
          record.layout?.columns === 2 ||
          record.layout?.columns === 3 ||
          record.layout?.columns === 4
            ? record.layout.columns
            : 4,
      },
    };
  }
  return structuredClone(DEFAULT_WORD_COUNT_TIERS_CONFIG);
}

/**
 * 宽松结构归一化（对齐 asWordCountTiersConfig 的做法）：
 * 只校验形状不校验取值，编辑中间态（清空数字）不会把整个表单打回默认值；
 * 取值合法性由保存时的 zod + DB 校验兜底。
 * 2026-12-10 前的星尘形状（credits、total_cap_credits、invitee_registered）读进来时换成新形状：
 * 只留两条可编辑规则、缺天数补推荐值，运营发布一次即完成切换。
 */
export function asInviteRewardRules(value: unknown): InviteRewardRulesConfig {
  const rules = (value as { rules?: unknown } | null)?.rules;
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Array.isArray(rules)) {
    return structuredClone(DEFAULT_INVITE_REWARD_RULES);
  }
  const defaults = new Map(DEFAULT_INVITE_REWARD_RULES.rules.map((rule) => [rule.rule_key, rule]));
  const normalized = INVITE_REWARD_EDITABLE_RULE_KEYS.flatMap((ruleKey) => {
    const raw = rules.find(
      (rule): rule is Record<string, unknown> =>
        Boolean(rule) &&
        typeof rule === 'object' &&
        (rule as { rule_key?: unknown }).rule_key === ruleKey
    );
    if (!raw) return [];
    const fallback = defaults.get(ruleKey);
    return [
      {
        rule_key: ruleKey,
        enabled: raw.enabled === true,
        free_chat_days:
          typeof raw.free_chat_days === 'number'
            ? raw.free_chat_days
            : (fallback?.free_chat_days ?? 1),
        ...(ruleKey === 'invitee_chat_rounds'
          ? {
              threshold_rounds: typeof raw.threshold_rounds === 'number' ? raw.threshold_rounds : 3,
            }
          : {}),
      },
    ];
  });
  return normalized.length > 0
    ? { rules: normalized }
    : structuredClone(DEFAULT_INVITE_REWARD_RULES);
}

/** 简介挂链接配置：形状不全时逐项补推荐值，取值合法性由保存时校验兜底。 */
export function asBioLinkConfig(value: unknown): BioLinkConfig {
  const fallback = DEFAULT_BIO_LINK_CONFIG;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return structuredClone(fallback);
  const record = value as Partial<BioLinkConfig>;
  const num = (input: unknown, otherwise: number) =>
    typeof input === 'number' ? input : otherwise;
  const urls = (input: unknown) =>
    Array.isArray(input) ? input.filter((url): url is string => typeof url === 'string') : [];
  return {
    enabled: record.enabled === true,
    daily_credits: num(record.daily_credits, fallback.daily_credits),
    cap_days: num(record.cap_days, fallback.cap_days ?? 3),
    monthly_credits: num(record.monthly_credits, fallback.monthly_credits),
    intro_text: typeof record.intro_text === 'string' ? record.intro_text : fallback.intro_text,
    prompt: {
      enabled: record.prompt?.enabled !== false,
      min_account_age_days: num(
        record.prompt?.min_account_age_days,
        fallback.prompt.min_account_age_days
      ),
      max_shows: num(record.prompt?.max_shows, fallback.prompt.max_shows),
      min_interval_hours: num(
        record.prompt?.min_interval_hours,
        fallback.prompt.min_interval_hours
      ),
    },
    tutorial: { ios: urls(record.tutorial?.ios), android: urls(record.tutorial?.android) },
  };
}

export function asInviteCenterConfig(value: unknown): InviteCenterConfig {
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Array.isArray((value as InviteCenterConfig).copy_templates)
  ) {
    const record = value as InviteCenterConfig;
    return {
      poster_url: typeof record.poster_url === 'string' ? record.poster_url : '',
      copy_templates: record.copy_templates.map((template) =>
        typeof template === 'string' ? template : ''
      ),
    };
  }
  return structuredClone(DEFAULT_INVITE_CENTER_CONFIG);
}

export function asPaymentPlansConfig(value: unknown): PaymentPlansConfig {
  if (Array.isArray(value)) {
    return { plans: value as PaymentPlan[], payment_channels: DEFAULT_PAYMENT_CHANNELS_CONFIG };
  }
  if (value && typeof value === 'object' && Array.isArray((value as PaymentPlansConfig).plans)) {
    const record = value as Partial<PaymentPlansConfig>;
    return {
      plans: record.plans ?? [],
      payment_channels: {
        alipay_enabled: record.payment_channels?.alipay_enabled === true,
        wxpay_enabled: record.payment_channels?.wxpay_enabled === true,
        default_payment_type:
          record.payment_channels?.default_payment_type === 'wxpay' ? 'wxpay' : 'alipay',
      },
    };
  }
  return { plans: [], payment_channels: DEFAULT_PAYMENT_CHANNELS_CONFIG };
}
