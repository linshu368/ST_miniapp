/** 画一张多少钱：免费次数优先，用完按运营配置收，VIP 打折。展示和受理用同一套算法。 */
import { roundHalfUpToInteger } from '@miniapp/shared';
import { readVipStrategy } from '../../platform/vip-strategy.js';
import { quoteVipMediaPrice, type VipMediaPriceQuote } from '../vip/media-pricing.js';
import { VipStatusService } from '../vip/vip-status.js';

export interface ChatImagePrice {
  quote: VipMediaPriceQuote;
  freeTrialLimit: number;
  /** 冻结进计费记录，事后能还原当时为什么是这个价 */
  snapshot: Record<string, string | number | null>;
}

/** 会员状态读不到会抛错：不能按原价收会员的钱，由路由返回稍后重试。 */
export async function priceChatImage(userId: string, credits: number): Promise<ChatImagePrice> {
  const [status, strategy] = await Promise.all([
    new VipStatusService().getStatusStrict(userId),
    readVipStrategy(),
  ]);
  const quote = quoteVipMediaPrice({
    originalCredits: roundHalfUpToInteger(credits),
    originalPriceLabel: `${credits} 星尘`,
    vipActive: status.active,
    discountRate: strategy.discountRate,
    isFreeTrial: false,
  });
  return {
    quote,
    freeTrialLimit: strategy.limits.basic_image,
    snapshot: {
      original_credits: quote.originalCredits,
      vip_discount_rate: quote.discountRate,
      vip_discount_config_version: quote.discountRate === null ? null : strategy.discountVersion,
      vip_valid_until: status.active ? status.valid_until : null,
    },
  };
}
