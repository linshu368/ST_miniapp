import type { VipPlan, VipStatus } from '@miniapp/shared';
import { formatNumber } from '@/lib/utils/payment';

/** 配置与接口里赠送仍分 bonus/main 两项，2026-12-09 起都进同一个钱包，展示只给合计。 */
export function rewardCreditsLabel(bonus: number, main: number): string {
  return `${formatNumber(bonus + main)} 星尘`;
}

export function vipPlanRewardLabel(
  plan: Pick<VipPlan, 'bonus_credits' | 'bonus_main_credits'>
): string {
  return rewardCreditsLabel(plan.bonus_credits, plan.bonus_main_credits ?? 0);
}

export function vipCheckinRewardLabel(benefits: NonNullable<VipStatus['benefits']>): string {
  return rewardCreditsLabel(
    benefits.checkin_bonus_credits ?? benefits.checkin_vip_credits,
    benefits.checkin_main_credits ?? 0
  );
}
