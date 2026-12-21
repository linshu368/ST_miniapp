/**
 * VIP 临期续费（12-18）的虚构数据：时间都相对「现在」算，打开就落在对应阶段。
 * - vip-renewal-day：会员 3 天后到期，今天是畅聊日（1 小时前开始）→ 连续 8 天；
 * - vip-renewal-last48：30 小时后到期，窗口里的畅聊日已过 → 倒计时 + 6 天。
 * 两个场景都给续费弹窗；价格只在 VIP 页出现。
 */
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const VIP_RENEWAL_SCENARIOS = {
  'vip-renewal-day': {
    label: 'VIP 续费 · 畅聊日',
    description:
      '会员 3 天后到期、今天是畅聊日：续费弹窗「8 天 连续免费畅聊」、发现页细条、VIP 卡续费行、VIP 页九折价',
    path: '/characters',
  },
  'vip-renewal-last48': {
    label: 'VIP 续费 · 最后 48 小时',
    description: '会员 30 小时后到期：倒计时、送 6 天畅聊（平时 5 天）、VIP 页九折价',
    path: '/characters',
  },
} as const;

export type VipRenewalScenario = keyof typeof VIP_RENEWAL_SCENARIOS;

export function isVipRenewalScenario(scenario: string): scenario is VipRenewalScenario {
  return scenario in VIP_RENEWAL_SCENARIOS;
}

const iso = (ms: number) => new Date(ms).toISOString();

export function vipRenewalFixture(scenario: VipRenewalScenario, nowMs = Date.now()) {
  const dayStart = nowMs - HOUR;
  const dayEnd = dayStart + DAY;
  const onVipDay = scenario === 'vip-renewal-day';
  const validUntil = onVipDay ? nowMs + 3 * DAY : nowMs + 30 * HOUR;
  const offer = {
    ends_at: iso(validUntil),
    phase: onVipDay ? 'vip_day' : 'last48',
    price_cents: 5288,
    original_price_cents: 5888,
    saved_credits: 600,
    bonus_credits: 3000,
    free_chat_days: 6,
    normal_free_chat_days: 5,
    vip_day: onVipDay ? { starts_at: iso(dayStart), ends_at: iso(dayEnd) } : null,
    chain: onVipDay ? { starts_at: iso(dayStart), ends_at: iso(dayEnd + 7 * DAY), days: 8 } : null,
  };
  return {
    status: {
      active: true,
      valid_from: iso(validUntil - 31 * DAY),
      valid_until: iso(validUntil),
      remaining_days: Math.ceil((validUntil - nowMs) / DAY),
      last_plan_id: 'month',
      entry_badge_visible: false,
      renewal_offer: offer,
    },
    prompt: { kind: 'vip_renewal', at_rounds: 0, offer },
  };
}
