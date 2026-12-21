/**
 * VIP 续费提醒文案（消息中心 + TG 私信）。数字都取自发送时的续费优惠（配置 + 会员到期时间），
 * 卖点顺序按用户要求：免费畅聊天数第一，省多少星尘第二；价格不出现在提醒里。
 * 时间一律按北京时间写。
 */
import {
  vipRenewalDiscountLabel,
  type VipReminderWindow,
  type VipRenewalOffer,
} from '@miniapp/shared';

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export function shanghaiClock(iso: string): { md: string; hm: string; weekday: string } {
  const local = new Date(Date.parse(iso) + BEIJING_OFFSET_MS);
  const pad = (value: number) => String(value).padStart(2, '0');
  return {
    md: `${local.getUTCMonth() + 1}月${local.getUTCDate()}日`,
    hm: `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`,
    weekday: WEEKDAYS[local.getUTCDay()] ?? '',
  };
}

function discountLabel(offer: VipRenewalOffer): string | null {
  return vipRenewalDiscountLabel(offer.price_cents, offer.original_price_cents);
}

/** 「（平时 5 天）」：平时也送且少于续费送的天数才写 */
function usualDays(offer: VipRenewalOffer): string {
  const usual = offer.normal_free_chat_days;
  return usual > 0 && usual < offer.free_chat_days ? `（平时 ${usual} 天）` : '';
}

function savedText(offer: VipRenewalOffer, prefix: string): string {
  return offer.saved_credits > 0 ? `${prefix}省 ${offer.saved_credits} 星尘` : '';
}

export interface ReminderCopy {
  title: string;
  body: string;
}

/** 消息中心提醒；offer 为 null（优惠关着）时退回不带优惠的到期提醒。 */
export function renewalReminderCopy(
  window: VipReminderWindow,
  validUntil: string,
  offer: VipRenewalOffer | null
): ReminderCopy {
  const expiry = shanghaiClock(validUntil);
  if (!offer) {
    return window === 'renewal_open'
      ? {
          title: 'VIP 即将到期',
          body: `你的 VIP 将于 ${expiry.md} ${expiry.hm} 到期，续费后有效期顺延。`,
        }
      : { title: 'VIP 今日到期', body: `你的 VIP 今天 ${expiry.hm} 到期，续费后有效期顺延。` };
  }
  const label = discountLabel(offer);
  if (window === 'renewal_open') {
    const day = offer.vip_day && offer.chain ? shanghaiClock(offer.vip_day.starts_at) : null;
    const dayPart =
      day && offer.chain
        ? `；${day.md}（${day.weekday}）畅聊日里续费，免费畅聊连续 ${offer.chain.days} 天`
        : '';
    return {
      title: label ? `VIP 续费${label}已开启` : 'VIP 续费优惠已开启',
      body:
        `你的 VIP ${expiry.md} ${expiry.hm} 到期。到期前续费送 ${offer.free_chat_days} 天免费畅聊` +
        `${usualDays(offer)}${savedText(offer, '，还')}${dayPart}。`,
    };
  }
  const chatPart =
    offer.phase === 'vip_day' && offer.chain
      ? `今天是畅聊日，现在续费免费畅聊连续 ${offer.chain.days} 天`
      : `现在续费送 ${offer.free_chat_days} 天免费畅聊`;
  return {
    title: 'VIP 今日到期',
    body: `今天 ${expiry.hm} 到期，${label ?? '续费优惠'}同时截止。${chatPart}${savedText(offer, '，还')}。`,
  };
}

export type RenewalDmKind = 'renewal_open' | 'vip_day' | 'last48';

export interface RenewalDmCopy {
  /** Telegram HTML；只含固定文案和数字，没有用户输入 */
  text: string;
  buttonText: string;
}

export function renewalDmCopy(kind: RenewalDmKind, offer: VipRenewalOffer): RenewalDmCopy {
  const expiry = shanghaiClock(offer.ends_at);
  const label = discountLabel(offer);
  const buttonText = label ? `${label}续费 ›` : '去续费 ›';
  const saved =
    offer.saved_credits > 0 ? `，${label ?? '续费'}还省 ${offer.saved_credits} 星尘` : '';
  if (kind === 'vip_day' && offer.chain) {
    const until = shanghaiClock(offer.chain.ends_at);
    return {
      buttonText,
      text:
        `今天是畅聊日。现在续费，免费畅聊一直到 ${until.md} ${until.hm}，<b>连续 ${offer.chain.days} 天</b>。\n` +
        `你的 VIP ${expiry.md} ${expiry.hm} 到期${saved}。`,
    };
  }
  if (kind === 'renewal_open') {
    const day = offer.vip_day && offer.chain ? shanghaiClock(offer.vip_day.starts_at) : null;
    const chat =
      day && offer.chain
        ? `${day.md}（${day.weekday}）畅聊日里续费，${offer.free_chat_days} 天免费畅聊接在畅聊日后面，` +
          `连上下${day.weekday}，<b>连续 ${offer.chain.days} 天免费畅聊</b>。`
        : `现在续费送 <b>${offer.free_chat_days} 天免费畅聊</b>${usualDays(offer)}。`;
    return {
      buttonText,
      text:
        `你的 VIP ${expiry.md} ${expiry.hm} 到期，${label ?? '续费优惠'}已开启。\n${chat}` +
        (offer.bonus_credits > 0
          ? `\n照样送 ${offer.bonus_credits} 星尘${saved}。`
          : saved
            ? `\n${saved.slice(1)}。`
            : ''),
    };
  }
  return {
    buttonText,
    text:
      `你的 VIP ${expiry.md} ${expiry.hm} 到期，${label ?? '续费优惠'}同时截止。\n` +
      `现在续费送 <b>${offer.free_chat_days} 天免费畅聊</b>${usualDays(offer)}${savedText(offer, '，还')}。`,
  };
}
