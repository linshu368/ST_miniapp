'use client';

import { Crown, Loader2, Sparkles } from 'lucide-react';
import type { VipPlan, VipStatus } from '@miniapp/shared';

import { Button } from '@/components/ui/button';
import { formatNumber, formatYuanShort } from '@/lib/utils/payment';
import type { LiveRenewal } from '@/lib/vip/renewal';
import { vipCheckinRewardLabel, vipPlanRewardLabel } from '@/lib/vip/rewards';

import { VipFreeZoneBenefit } from './vip-free-zone-benefit';
import { RenewalCountdownRow, RenewalFreeChatBox } from './vip-renewal-plan-parts';

/**
 * VIP 页的月卡块：标题、价格、免费畅聊、赠送星尘、签到说明。
 * 临期续费窗口里标题挂「九折」、价格划掉原价、畅聊框换成续费版，底部加省多少 + 倒计时。
 */
export function VipMonthlyPlanSection({
  isLoading,
  isError,
  monthlyPlan,
  vipActive,
  benefits,
  renewal,
  onRetry,
}: {
  isLoading: boolean;
  isError: boolean;
  monthlyPlan: VipPlan | undefined;
  vipActive: boolean;
  benefits: VipStatus['benefits'] | undefined;
  /** 有效会员此刻的续费优惠；没有就是平时的样子 */
  renewal: LiveRenewal | null;
  onRetry: () => void;
}) {
  const purchaseClosed = monthlyPlan?.available === false;
  return (
    <section aria-label="VIP 月卡">
      {isLoading ? (
        <div className="flex items-center justify-center rounded-[24px] border border-border bg-card py-10 text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
          正在读取月卡
        </div>
      ) : isError ? (
        <div className="rounded-[24px] border border-destructive/30 bg-destructive/5 px-4 py-6 text-center">
          <p className="text-sm font-semibold">月卡没加载出来，再试一次吧</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
            重新加载
          </Button>
        </div>
      ) : !monthlyPlan ? (
        <p className="rounded-[24px] border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          VIP 月卡暂未开放，请稍后再来
        </p>
      ) : (
        <div className="relative overflow-hidden rounded-[24px] border border-primary/40 bg-[linear-gradient(120deg,hsl(var(--primary)/0.14),hsl(var(--card))_75%)] p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 text-sm font-bold">
                <Crown className="size-4 text-primary" aria-hidden />
                {vipActive ? '续费 VIP 月卡' : 'VIP 月卡'}
                {renewal ? (
                  <span className="rounded-md bg-[linear-gradient(180deg,#f2d4a7,#c4935f)] px-1.5 py-px text-[10.5px] font-extrabold text-[#2a1c10]">
                    {renewal.label}
                  </span>
                ) : null}
              </p>
              <p className="mt-2 text-[11px] text-muted-foreground">
                {monthlyPlan.duration_days} 天完整会员权益
              </p>
            </div>
            <p className="text-primary">
              <span className="text-xs">¥</span>
              <span className="ml-0.5 text-[30px] font-bold leading-9 tabular-nums">
                {formatYuanShort(renewal ? renewal.offer.price_cents : monthlyPlan.price_cents)}
              </span>
              <span className="ml-1 text-[10px] text-muted-foreground">/期</span>
              {renewal ? (
                <s className="ml-1.5 text-[11px] text-muted-foreground">
                  ¥{formatYuanShort(renewal.offer.original_price_cents)}
                </s>
              ) : null}
            </p>
          </div>
          {renewal ? (
            <RenewalFreeChatBox live={renewal} />
          ) : (
            <VipFreeZoneBenefit renewing={vipActive} />
          )}
          {monthlyPlan.bonus_credits + (monthlyPlan.bonus_main_credits ?? 0) > 0 ? (
            <div className="mt-4 flex items-start gap-2 rounded-2xl border border-primary/15 bg-primary/[0.06] px-3 py-2.5">
              <Sparkles className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
              <div>
                <p className="text-xs font-semibold text-primary">
                  {vipActive ? '续费再赠' : '开通赠'} {vipPlanRewardLabel(monthlyPlan)}
                </p>
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {vipActive ? '续费' : '开通'}后到账
                </p>
              </div>
            </div>
          ) : null}
          {renewal ? <RenewalCountdownRow live={renewal} /> : null}
          {benefits ? (
            <p className="mt-3 text-[10px] leading-5 text-muted-foreground">
              会员每日签到 {vipCheckinRewardLabel(benefits)}（非会员新玩家每日{' '}
              {formatNumber(benefits.checkin_base_credits)}），记得来领取。
            </p>
          ) : null}
        </div>
      )}
      {purchaseClosed ? (
        <p className="mt-2 px-1 text-xs text-muted-foreground">月卡购买暂未开放，请稍后再来。</p>
      ) : null}
    </section>
  );
}
