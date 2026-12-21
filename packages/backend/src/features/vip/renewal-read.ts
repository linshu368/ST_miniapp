/**
 * 展示类读取（/api/vip/status、增长弹窗）：此刻这位会员的续费优惠。读任何配置失败都按没有优惠，
 * 页面照旧原价、不弹窗，只打一条 warn；下单走 renewal-order.ts 的严格读取。
 */
import type { VipRenewalOffer } from '@miniapp/shared';

import type { SettlementLogger } from '../payment/usecases/PaymentSettlement.js';
import { fetchFreeZoneConfig } from '../free-zone/config.js';
import { readVipStrategy } from '../../platform/vip-strategy.js';
import {
  readVipRenewalConfig,
  renewalFreeZoneAccess,
  resolveVipRenewalOffer,
  RENEWAL_WINDOW_MS,
} from './renewal-offer.js';

export async function readVipRenewalOffer(input: {
  userId: string;
  validUntil: string | null;
  nowMs: number;
  log?: SettlementLogger;
}): Promise<VipRenewalOffer | null> {
  const validUntilMs = input.validUntil ? Date.parse(input.validUntil) : Number.NaN;
  // 绝大多数人不在窗口里：先用到期时间筛掉，不读配置
  if (!(validUntilMs > input.nowMs && validUntilMs - RENEWAL_WINDOW_MS <= input.nowMs)) return null;
  const started = Date.now();
  try {
    const [config, strategy, freeZone] = await Promise.all([
      readVipRenewalConfig(),
      readVipStrategy(),
      fetchFreeZoneConfig(),
    ]);
    return resolveVipRenewalOffer({
      config,
      plan: strategy.plans.month,
      validUntil: input.validUntil,
      nowMs: input.nowMs,
      access: renewalFreeZoneAccess(freeZone),
    });
  } catch (err) {
    input.log?.sys.warn(
      {
        err,
        event: 'vip.renewal.offer_failed',
        userId: input.userId,
        durationMs: Date.now() - started,
      },
      '读取 VIP 续费优惠失败，按没有优惠展示'
    );
    return null;
  }
}
