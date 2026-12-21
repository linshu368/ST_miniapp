/**
 * 下单时决定这张 VIP 订单是否按临期续费成交。会员到期与配置都严格读：读失败让下单失败、前端提示重试，
 * 不能悄悄把窗口内会员该享的续费价降级成原价收钱。
 */
import { MiniappVipRepository } from '../../infrastructure/repositories/MiniappVipRepository.js';
import type { VipRenewalTerms } from '../payment/domain/rechargeRules.js';
import { inRenewalWindow, readVipRenewalConfigStrict } from './renewal-offer.js';

let repository: MiniappVipRepository | null = null;
const vip = () => (repository ??= new MiniappVipRepository());

export async function readVipRenewalTermsForOrder(
  userId: string,
  nowMs: number
): Promise<VipRenewalTerms | null> {
  const [config, validUntil] = await Promise.all([
    readVipRenewalConfigStrict(),
    vip().readValidUntil(userId),
  ]);
  if (!config?.enabled || !validUntil) return null;
  if (!inRenewalWindow(Date.parse(validUntil), nowMs)) return null;
  return { price_cents: config.price_cents, free_chat_days: config.free_chat_days };
}
