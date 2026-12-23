'use client';

import Link from 'next/link';
import { Headphones } from 'lucide-react';
import type { PaymentProductType } from '@miniapp/shared';

import { cn } from '@/lib/utils';
import {
  recordPaymentGuidance,
  type PaymentGuidanceTrigger,
} from '@/lib/perf/payment-guidance-events';

export const PAYMENT_SUPPORT_PATH = '/profile/support';

/** 多次没付成功时的客服入口；充值页、VIP 页与订单页共用同一文案。 */
export function PaymentSupportHint({
  productType,
  trigger,
  className,
}: {
  productType: PaymentProductType;
  trigger: PaymentGuidanceTrigger;
  className?: string;
}) {
  return (
    <p
      className={cn(
        'flex items-center justify-between gap-2 text-[12px] leading-5 text-muted-foreground',
        className
      )}
    >
      <span>多次没付成功？换个支付方式，或让客服帮你看看</span>
      <Link
        href={PAYMENT_SUPPORT_PATH}
        onClick={() => recordPaymentGuidance({ action: 'contact_support', trigger, productType })}
        className="inline-flex min-h-11 shrink-0 items-center gap-1 font-medium text-primary"
      >
        <Headphones className="size-3.5" aria-hidden />
        联系客服
      </Link>
    </p>
  );
}
