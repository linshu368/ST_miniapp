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

function switchChannelPath(order: PaymentOrder, target: PaymentType, returnTo: string | null) {
  const search = new URLSearchParams({ payment_type: target });
  if (returnTo) search.set('returnTo', returnTo);
  if (order.product_type === 'vip') return `/vip?${search}`;
  // 充值页有多个套餐，带上原套餐让用户换渠道后不必重选。
  if (order.product_id) search.set('plan', order.product_id);
  return `/profile/recharge?${search}`;
}

/**
 * 订单页 pending 引导：用户去过收银台又回来（或停留 20 秒）仍未到账时出现。
 * 给出网络建议、换支付方式和多次失败时的客服入口；订单到账后由父组件切到成功态自然消失。
 */
export function PaymentReturnGuidance({
  order,
  trigger,
  returnTo,
}: {
  order: PaymentOrder;
  trigger: PaymentReturnTrigger;
  returnTo: string | null;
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
        还没付成功？可以这样试试
      </h2>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
        <li>
          收银台打不开或一直转圈：若开着
          VPN，请关闭全局模式（规则分流）或切换至亚洲节点（香港/新加坡/日本），仍不行可临时关闭
          VPN，再点上方「重新打开支付页」。
        </li>
        <li>已经在支付宝/微信里付过款：留在本页稍等，到账后会自动跳转，不要重复下单。</li>
      </ul>
      {otherEnabled ? (
        <Button
          variant="outline"
          onClick={() => {
            recordPaymentGuidance({
              action: 'switch_channel',
              trigger,
              paymentType: other,
              productType,
            });
            router.replace(switchChannelPath(order, other, returnTo));
          }}
          className="mt-3 h-11 w-full rounded-xl border-border"
        >
          换{paymentTypeLabel(other)}支付
        </Button>
      ) : null}
      {supportVisible ? (
        <PaymentSupportHint productType={productType} trigger={trigger} className="mt-2" />
      ) : null}
    </section>
  );
}
