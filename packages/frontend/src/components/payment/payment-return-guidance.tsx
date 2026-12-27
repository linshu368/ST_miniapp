'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Lightbulb } from 'lucide-react';
import type { PaymentOrder, PaymentType } from '@miniapp/shared';

import { Button } from '@/components/ui/button';
import { usePaymentPlansQuery, useRecentPaymentOrdersQuery } from '@/lib/api/payment';
import { otherPaymentType, shouldSuggestSupport } from '@/lib/payment/retry-policy';
import type { PaymentReturnTrigger } from '@/lib/payment/use-payment-return-signal';
import { recordPaymentGuidance } from '@/lib/perf/payment-guidance-events';
import { paymentTypeLabel } from '@/lib/utils/payment';
import { PaymentSupportHint } from './payment-support-hint';

export function switchChannelPath(
  order: PaymentOrder,
  target: PaymentType,
  returnTo: string | null
) {
  const search = new URLSearchParams({ payment_type: target });
  if (returnTo) search.set('returnTo', returnTo);
  if (order.product_type === 'vip') return `/vip?${search}`;
  // 充值页有多个套餐，带上原套餐让用户换渠道后不必重选。
  if (order.product_id) search.set('plan', order.product_id);
  return `/profile/recharge?${search}`;
}

/**
 * 订单页 pending 引导：用户去过收银台又回来（或停留 20 秒）仍未到账时出现。
 * 将「换另一种支付方式」前置为首屏主挽回动作，避免长文案把切换入口压到视野外。
 */
export function PaymentReturnGuidance({
  order,
  trigger,
  returnTo,
  onSwitchChannel,
  switching = false,
}: {
  order: PaymentOrder;
  trigger: PaymentReturnTrigger;
  returnTo: string | null;
  onSwitchChannel?: (target: PaymentType) => void;
  switching?: boolean;
}) {
  const router = useRouter();
  const productType = order.product_type ?? 'credits';
  const channels = usePaymentPlansQuery().data?.payment_channels;
  const recent = useRecentPaymentOrdersQuery();
  const supportVisible = shouldSuggestSupport(recent.data?.items, Date.now());
  const other = otherPaymentType(order.payment_type);
  const otherEnabled = channels
    ? other === 'alipay'
      ? channels.alipay_enabled
      : channels.wxpay_enabled
    : false;
  const preferSwitch = other === (channels?.default_payment_type ?? 'wxpay');

  const reportedRef = useRef(false);
  useEffect(() => {
    if (reportedRef.current) return;
    reportedRef.current = true;
    recordPaymentGuidance({
      action: 'return_guidance_shown',
      trigger,
      paymentType: order.payment_type,
      productType,
    });
  }, [order.payment_type, productType, trigger]);

  return (
    <section
      aria-label="支付遇到问题"
      className="w-full rounded-2xl border border-border bg-secondary/60 p-4 text-[13px] leading-[1.65]"
    >
      <h2 className="flex items-center gap-1.5 font-semibold text-foreground">
        <Lightbulb className="size-4 text-primary" aria-hidden />
        还没付成功？试试换一种方式
      </h2>
      {otherEnabled ? (
        <Button
          variant={preferSwitch ? 'default' : 'outline'}
          disabled={switching}
          onClick={() => {
            recordPaymentGuidance({
              action: 'switch_channel',
              trigger,
              paymentType: other,
              productType,
            });
            if (onSwitchChannel) {
              onSwitchChannel(other);
              return;
            }
            router.replace(switchChannelPath(order, other, returnTo));
          }}
          className={
            preferSwitch
              ? 'mt-3 h-11 w-full rounded-xl bg-primary font-semibold text-primary-foreground hover:opacity-90 border-0 disabled:opacity-60'
              : 'mt-3 h-11 w-full rounded-xl border-border disabled:opacity-60'
          }
        >
          {switching
            ? '正在切换支付方式…'
            : other === 'wxpay'
              ? '改用微信支付（更快更稳）'
              : `改用${paymentTypeLabel(other)}支付`}
        </Button>
      ) : null}
      <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
        <li>
          收银台打不开或转圈：请关闭 VPN
          全局模式（改规则分流或亚洲节点），再点「继续支付」刷新支付页。
        </li>
        <li>若已完成扣款请留在本页稍候，到账后会自动跳转，无需重复下单。</li>
      </ul>
      {supportVisible ? (
        <PaymentSupportHint productType={productType} trigger={trigger} className="mt-2" />
      ) : null}
    </section>
  );
}
