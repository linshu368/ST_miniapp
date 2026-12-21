import {
  vipRenewalDiscountLabel,
  type VipRenewalOffer,
  type VipRenewalPhase,
} from '@miniapp/shared';

/**
 * VIP 临期续费（2026-12-18）在前端的展示口径。阶段和「连续 N 天」按此刻重新算：
 * 页面开着跨过畅聊日或最后 48 小时，不用等接口刷新就换文案；过了到期时刻整个优惠消失。
 * 卖点顺序：免费畅聊天数第一，省多少星尘第二；价格只在 VIP 付款页出现。
 */

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const URGENT_MS = 48 * HOUR_MS;
const BEIJING_OFFSET_MS = 8 * HOUR_MS;
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export interface LiveRenewal {
  offer: VipRenewalOffer;
  phase: VipRenewalPhase;
  /** 畅聊日还没结束时才有：在它里面续费能连续畅聊的整段（畅聊日之前也有，供「周四续费」预告） */
  chain: NonNullable<VipRenewalOffer['chain']> | null;
  /** 「九折」；算不出折扣时为「续费优惠」 */
  label: string;
  endsAtMs: number;
  /** 最后 48 小时：倒计时改成时分秒 */
  urgent: boolean;
}

export function liveRenewal(
  offer: VipRenewalOffer | null | undefined,
  nowMs: number
): LiveRenewal | null {
  if (!offer) return null;
  const endsAtMs = Date.parse(offer.ends_at);
  if (!(nowMs < endsAtMs)) return null;
  const dayStart = offer.vip_day ? Date.parse(offer.vip_day.starts_at) : Number.NaN;
  const dayEnd = offer.vip_day ? Date.parse(offer.vip_day.ends_at) : Number.NaN;
  const chain = offer.chain && dayEnd > nowMs ? offer.chain : null;
  // 畅聊日阶段 = 此刻续费能连上；连不上（没有连接段）就按普通临期 / 最后 48 小时展示
  const urgent = nowMs >= endsAtMs - URGENT_MS;
  const phase: VipRenewalPhase =
    chain && dayStart <= nowMs ? 'vip_day' : urgent ? 'last48' : 'open';
  return {
    offer,
    phase,
    chain,
    label: vipRenewalDiscountLabel(offer.price_cents, offer.original_price_cents) ?? '续费优惠',
    endsAtMs,
    urgent,
  };
}

/** 北京时间的「12 月 24 日」「12:00」「周四」 */
export function beijingClock(iso: string): { md: string; hm: string; weekday: string } {
  const local = new Date(Date.parse(iso) + BEIJING_OFFSET_MS);
  const pad = (value: number) => String(value).padStart(2, '0');
  return {
    md: `${local.getUTCMonth() + 1} 月 ${local.getUTCDate()} 日`,
    hm: `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`,
    weekday: WEEKDAYS[local.getUTCDay()] ?? '',
  };
}

/** 「12:03:09」；超过 99 小时也照写小时数 */
export function formatHms(ms: number): string {
  if (!(ms > 0)) return '00:00:00';
  const pad = (value: number) => String(value).padStart(2, '0');
  const totalSeconds = Math.floor(ms / 1000);
  return `${pad(Math.floor(totalSeconds / 3600))}:${pad(Math.floor((totalSeconds % 3600) / 60))}:${pad(totalSeconds % 60)}`;
}

/** 「3 天 4 小时」；不到一天写「5 小时」 */
export function formatDayHours(ms: number): string {
  if (!(ms > 0)) return '0 小时';
  const days = Math.floor(ms / DAY_MS);
  const hours = Math.floor((ms % DAY_MS) / HOUR_MS);
  return days > 0 ? `${days} 天 ${hours} 小时` : `${hours} 小时`;
}

/** 平时开通送的天数少于续费送的才提「平时 N 天」 */
export function usualFreeChatDays(offer: VipRenewalOffer): number | null {
  const usual = offer.normal_free_chat_days;
  return usual > 0 && usual < offer.free_chat_days ? usual : null;
}

// ── 秘境页细条「今天不再显示」：按北京日期记在本机 ─────────────────────────────
const STRIP_CLOSED_KEY = 'vip_renewal_strip_closed_on';

function beijingDateKey(nowMs: number): string {
  return new Date(nowMs + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

export function isRenewalStripClosedToday(nowMs: number): boolean {
  try {
    return window.localStorage.getItem(STRIP_CLOSED_KEY) === beijingDateKey(nowMs);
  } catch {
    return false;
  }
}

export function closeRenewalStripToday(nowMs: number): void {
  try {
    window.localStorage.setItem(STRIP_CLOSED_KEY, beijingDateKey(nowMs));
  } catch {
    // 无痕模式等写不进去：只在这次打开里隐藏
  }
}
