'use client';

import { Check, ChevronRight } from 'lucide-react';
import type { PaymentType } from '@miniapp/shared';

import { AlipayIcon, WeChatPayIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { paymentTypeLabel } from '@/lib/utils/payment';
import { RecommendBadge } from './recommend-badge';

/** 充值页底栏的支付方式单选；状态由 useCheckoutPaymentType 持有。 */
export function RechargePaymentTypePicker({
  paymentType,
  paymentTypes,
  visiblePaymentTypes,
  hasMorePaymentTypes,
  recommendedPaymentType,
  channelsLoaded = true,
  disabled,
  onSelect,
  onShowAll,
}: {
  paymentType: PaymentType;
  paymentTypes: PaymentType[];
  visiblePaymentTypes: PaymentType[];
  hasMorePaymentTypes: boolean;
  recommendedPaymentType: PaymentType | null;
  channelsLoaded?: boolean;
  disabled: boolean;
  onSelect: (type: PaymentType) => void;
  onShowAll: () => void;
}) {
  return (
    <div className="mb-2.5 flex min-h-11 items-center justify-between gap-2">
      <span className="shrink-0 text-[11px] text-muted-foreground dark:text-[#b2a5a4]">
        支付方式
      </span>
      <div role="radiogroup" aria-label="支付方式" className="flex flex-wrap justify-end gap-2">
        {visiblePaymentTypes.map((t) => {
          const active = paymentType === t;
          const Icon = t === 'alipay' ? AlipayIcon : WeChatPayIcon;
          return (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onSelect(t)}
              className={cn(
                'relative flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs transition-colors disabled:opacity-60',
                active
                  ? 'border-border dark:border-white/15 bg-secondary dark:bg-white/[0.04] text-foreground dark:text-[#f2ece5]'
                  : 'border-transparent text-muted-foreground dark:text-[#a99b9b] hover:bg-border/70 dark:hover:bg-white/5'
              )}
            >
              <Icon
                className={cn(
                  'size-4',
                  t === 'alipay'
                    ? 'text-[#1677ff] dark:text-[#409cff]'
                    : 'text-[#1d8a4c] dark:text-[#51bb7b]'
                )}
                aria-hidden
              />
              {paymentTypeLabel(t)}
              {t === recommendedPaymentType ? <RecommendBadge /> : null}
              {active ? (
                <Check className="ml-0.5 size-3 text-primary dark:text-[#d8c1a2]" aria-hidden />
              ) : null}
            </button>
          );
        })}
        {hasMorePaymentTypes ? (
          <button
            type="button"
            disabled={disabled}
            onClick={onShowAll}
            className="flex min-h-11 items-center gap-0.5 px-1 text-[11px] text-muted-foreground disabled:opacity-60 dark:text-[#a99b9b]"
          >
            更多支付方式
            <ChevronRight className="size-3" aria-hidden />
          </button>
        ) : null}
        {channelsLoaded && paymentTypes.length === 0 ? (
          <span className="text-xs text-muted-foreground dark:text-[#b2a5a4]">
            暂时用不了，稍后再试
          </span>
        ) : null}
      </div>
    </div>
  );
}
