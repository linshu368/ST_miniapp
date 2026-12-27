import type {
  PaymentChannelsConfig,
  PaymentOrderStatus,
  PaymentPlan,
  PaymentType,
} from '@miniapp/shared';

/** 分转元，保留 2 位小数（示例：600 → "6.00"） */
export function formatYuan(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** 分转元，整数元时去小数（示例：600 → "6"，2800 → "28"，2850 → "28.50"） */
export function formatYuanShort(cents: number): string {
  if (cents % 100 === 0) return String(Math.floor(cents / 100));
  return (cents / 100).toFixed(2);
}

/** 大数千分位；42800 → "42,800" */
export function formatNumber(n: number): string {
  return n.toLocaleString('en-US');
}

export function paymentTypeLabel(type: PaymentType): string {
  return type === 'alipay' ? '支付宝' : '微信';
}

/**
 * 按运营配置的默认渠道排序已启用支付方式：默认渠道排第一，确保「微信优先」时微信出现在首位。
 */
export function orderedPaymentTypes(channels: PaymentChannelsConfig | undefined): PaymentType[] {
  if (!channels) return [];
  const order: readonly PaymentType[] =
    channels.default_payment_type === 'wxpay' ? ['wxpay', 'alipay'] : ['alipay', 'wxpay'];
  return order.filter((type) =>
    type === 'alipay' ? channels.alipay_enabled : channels.wxpay_enabled
  );
}

/**
 * 派生收银台当前选中的支付方式：
 * - 配置未到达前保留外部传入偏好或兜底默认；
 * - 配置到达后，仅在用户主动点选/URL 偏好且该渠道仍启用时保留手选，否则始终跟随运营配置的默认渠道。
 */
export function resolveEffectivePaymentType(input: {
  selectedType: PaymentType | null;
  paymentTypes: PaymentType[];
  defaultPaymentType: PaymentType;
  loaded: boolean;
}): PaymentType {
  if (!input.loaded) return input.selectedType ?? input.defaultPaymentType;
  if (input.selectedType && input.paymentTypes.includes(input.selectedType)) {
    return input.selectedType;
  }
  return input.paymentTypes[0] ?? input.defaultPaymentType;
}

/**
 * 收银台默认露出的支付方式。
 * 支付宝优先时把微信收进「更多支付方式」；支付宝关闭或运营把默认渠道设为微信时，全部可用渠道直接露出（默认渠道排首位）。
 */
export function collapsedPaymentTypes(
  enabled: PaymentType[],
  defaultType: PaymentType
): PaymentType[] {
  if (!enabled.includes('alipay') || defaultType === 'wxpay') return enabled;
  return enabled.filter((type) => type !== 'wxpay');
}

export function orderStatusLabel(status: PaymentOrderStatus): string {
  switch (status) {
    case 'creating':
      return '创建中';
    case 'pending':
      return '待支付';
    case 'completed':
      return '支付成功';
    case 'expired':
      return '已过期';
    case 'failed':
      return '已失败';
    case 'superseded':
      return '已重新发起';
  }
}

/** 赠送比例，用于"+N% 赠送"小标；credits_amount 为 0 或 bonus 为 0 时返回 0 */
export function bonusPercent(plan: Pick<PaymentPlan, 'credits_amount' | 'bonus_credits'>): number {
  if (plan.credits_amount <= 0 || plan.bonus_credits <= 0) return 0;
  return Math.round((plan.bonus_credits / plan.credits_amount) * 100);
}

/** 省钱金额（分）；无原价或原价低于现价时返回 0 */
export function savingsCents(
  plan: Pick<PaymentPlan, 'price_cents' | 'original_price_cents'>
): number {
  if (plan.original_price_cents === null) return 0;
  const diff = plan.original_price_cents - plan.price_cents;
  return diff > 0 ? diff : 0;
}

/** 显示总到账数（主积分 + 赠送） */
export function totalCredits(plan: Pick<PaymentPlan, 'credits_amount' | 'bonus_credits'>): number {
  return plan.credits_amount + plan.bonus_credits;
}

/** 下单失败时筛选可安全直接展示给用户的服务端文案（渠道禁用/表面未开放/首充失效）。 */
export function resolveCheckoutCreateError(
  error: { code?: string; message?: string } | null | undefined,
  allowFirstRechargeCode = false
): { message: string; resetFirstRecharge: boolean } {
  const code = error?.code;
  if (allowFirstRechargeCode && code === 'FIRST_RECHARGE_INELIGIBLE' && error?.message) {
    return { message: error.message, resetFirstRecharge: true };
  }
  if ((code === 'PAYMENT_CHANNEL_DISABLED' || code === 'PAYMENT_DISABLED') && error?.message) {
    return { message: error.message, resetFirstRecharge: false };
  }
  return { message: '订单没创建成功，再试一次吧。', resetFirstRecharge: false };
}

/** 仅允许站内回跳地址，避免 returnTo 查询参数形成开放重定向。 */
export function safePaymentReturnTo(value: string | null): string | null {
  if (!value) return null;
  const base = 'https://miniapp.local';
  try {
    const url = new URL(value, base);
    if (url.origin !== base) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/**
 * 订单按相对时间分组（今天 / 昨天 / 本月 / 更早）；用于流水列表的段落标题。
 * 只用日历日粒度，不考虑时区的精细处理。
 */
export function groupLabelForDate(isoDate: string, now: Date = new Date()): string {
  const d = new Date(isoDate);
  const startOfDay = (date: Date) => {
    const x = new Date(date);
    x.setHours(0, 0, 0, 0);
    return x.getTime();
  };
  const todayStart = startOfDay(now);
  const diffDays = Math.floor((todayStart - startOfDay(d)) / 86_400_000);
  if (diffDays <= 0) return '今天';
  if (diffDays === 1) return '昨天';
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) return '本月';
  return `${d.getFullYear()}年${d.getMonth() + 1}月`;
}

/** 支付中倒计时：剩余秒数 */
export function remainingSeconds(expiresAtIso: string, now: number = Date.now()): number {
  const ms = Date.parse(expiresAtIso) - now;
  return Math.max(0, Math.floor(ms / 1000));
}

/** 秒 → "mm:ss" */
export function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
