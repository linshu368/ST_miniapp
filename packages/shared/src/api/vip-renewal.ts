import { z } from 'zod';

// 与 vip.ts 的商品边界相同；这里不从 vip.ts 引入，因为 vip.ts 要引用本文件的 schema（避免循环引用）。
const VIP_PLAN_PRICE_CENTS_MAX = 1_000_000;
const VIP_PLAN_BONUS_CREDITS_MAX = 1_000_000;

/**
 * VIP 临期续费优惠（2026-12-18）：会员到期前 VIP_RENEWAL_WINDOW_DAYS 天内续费，按续费价成交，
 * 并多送免费畅聊；在会员畅聊日里续费，送的畅聊接在畅聊日后面（连上下一次畅聊日）。
 * 过期后算新开通、原价。价格与天数在运营平台 vip_renewal_config 里改；窗口天数固定，
 * 因为数据库提醒窗口函数里写的也是 7 天，两边必须一致。
 */
export const VIP_RENEWAL_CONFIG_KEY = 'vip_renewal_config';
export const VIP_RENEWAL_WINDOW_DAYS = 7;
/** 最后 48 小时：弹窗、细条、倒计时进入紧迫阶段 */
export const VIP_RENEWAL_URGENT_HOURS = 48;
export const VIP_RENEWAL_FREE_CHAT_DAYS_MAX = 31;

export const VipRenewalConfigSchema = z
  .object({
    enabled: z.boolean(),
    price_cents: z.number().int().min(1).max(VIP_PLAN_PRICE_CENTS_MAX),
    free_chat_days: z.number().int().min(1).max(VIP_RENEWAL_FREE_CHAT_DAYS_MAX),
  })
  .strict();

export type VipRenewalConfig = z.infer<typeof VipRenewalConfigSchema>;

/** open：窗口内平常时段；vip_day：窗口里的会员畅聊日正在开放；last48：最后 48 小时 */
export const VipRenewalPhaseSchema = z.enum(['open', 'vip_day', 'last48']);
export type VipRenewalPhase = z.infer<typeof VipRenewalPhaseSchema>;

const IsoTime = z.string().datetime({ offset: true });
const Credits = z.number().int().min(0).max(VIP_PLAN_BONUS_CREDITS_MAX);

export const VipRenewalOfferSchema = z.object({
  /** 会员到期 = 续费价截止 */
  ends_at: IsoTime,
  phase: VipRenewalPhaseSchema,
  price_cents: z.number().int().min(1).max(VIP_PLAN_PRICE_CENTS_MAX),
  original_price_cents: z.number().int().min(1).max(VIP_PLAN_PRICE_CENTS_MAX),
  /** 比原价省下的钱按 1 分 = 1 星尘换算 */
  saved_credits: Credits,
  /** 续费照样送的星尘 */
  bonus_credits: Credits,
  /** 续费送几天免费畅聊 */
  free_chat_days: z.number().int().min(1).max(VIP_RENEWAL_FREE_CHAT_DAYS_MAX),
  /** 平时开通/续费送几天 */
  normal_free_chat_days: z.number().int().min(0).max(VIP_RENEWAL_FREE_CHAT_DAYS_MAX),
  /** 窗口里还没结束的那次会员畅聊日；已过或畅聊未开放为 null */
  vip_day: z.object({ starts_at: IsoTime, ends_at: IsoTime }).nullable(),
  /** 在这次畅聊日里续费能连续畅聊的整段（畅聊日 + 送的天数 + 下一次畅聊日） */
  chain: z
    .object({ starts_at: IsoTime, ends_at: IsoTime, days: z.number().int().min(1) })
    .nullable(),
});

export type VipRenewalOffer = z.infer<typeof VipRenewalOfferSchema>;

const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

/**
 * 「九折」这类字样：按实付比例向上取到 0.1 折（52.88/58.88 = 89.8% → 九折），
 * 写出来的折扣不会比实际更优惠。整数折用中文数字，其余写「8.5 折」。
 */
export function vipRenewalDiscountLabel(priceCents: number, originalCents: number): string | null {
  if (!(originalCents > 0) || !(priceCents > 0) || priceCents >= originalCents) return null;
  const tenths = Math.ceil((priceCents / originalCents) * 100 - 1e-9) / 10;
  if (Number.isInteger(tenths)) return `${CHINESE_DIGITS[tenths] ?? tenths}折`;
  return `${tenths.toFixed(1)} 折`;
}
