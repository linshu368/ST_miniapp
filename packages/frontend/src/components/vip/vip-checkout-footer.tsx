'use client';

import type { ReactNode } from 'react';
import { AlertCircle, ChevronRight } from 'lucide-react';
import type { PaymentType } from '@miniapp/shared';

import { AlipayIcon, WeChatPayIcon } from '@/components/icons';
import { RecommendBadge } from '@/components/payment/recommend-badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { paymentTypeLabel } from '@/lib/utils/payment';

export function VipCheckoutFooter({
  checkoutError,
  supportHint,
  paymentType,
  paymentTypes,
  visiblePaymentTypes,
  hasMorePaymentTypes,
  recommendedPaymentType,
  channelsLoaded = true,
  pending,
  payDisabled,
  payHighlighted,
  buttonLabel,
  onSelectPaymentType,
  onShowAllPaymentTypes,
  onPayClick,
}: {
  checkoutError: string | null;
  supportHint?: ReactNode;
  paymentType: PaymentType;
  paymentTypes: PaymentType[];
  visiblePaymentTypes: PaymentType[];
  hasMorePaymentTypes: boolean;
  recommendedPaymentType: PaymentType | null;
  channelsLoaded?: boolean;
  pending: boolean;
  payDisabled: boolean;
  payHighlighted: boolean;
  buttonLabel: ReactNode;
  onSelectPaymentType: (type: PaymentType) => void;
  onShowAllPaymentTypes: () => void;
  onPayClick: () => void;
}) {
  return (
    <div
      className="shrink-0 border-t border-border bg-background/95 px-4 py-3 backdrop-blur-md pc:bg-transparent pc:backdrop-blur-none"
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 0.75rem)' }}
    >
      {checkoutError ? (
        <p className="mb-2 flex items-start gap-2 text-[12px] text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {checkoutError}
        </p>
      ) : null}
      {supportHint}
      <div className="space-y-3">
        <div role="radiogroup" aria-label="支付方式" className="flex flex-wrap gap-2">
          {visiblePaymentTypes.map((type) => {
            const active = paymentType === type;
            const isAlipay = type === 'alipay';
            const Icon = isAlipay ? AlipayIcon : WeChatPayIcon;

            return (
              <button
                key={type}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={pending}
                onClick={() => onSelectPaymentType(type)}
                className={cn(
                  'relative flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-60',
                  active
                    ? isAlipay
                      ? 'border-[#1677FF] bg-[#1677FF]/15 text-[#0b55c4] dark:text-[#1677FF]'
                      : 'border-[#09B83E] bg-[#09B83E]/15 text-[#05702a] dark:text-[#09B83E]'
                    : 'border-border bg-card text-muted-foreground hover:bg-secondary'
                )}
              >
                <Icon className="h-4 w-4" aria-hidden />
                {paymentTypeLabel(type)}
                {type === recommendedPaymentType ? <RecommendBadge /> : null}
              </button>
            );
          })}
          {hasMorePaymentTypes ? (
            <button
              type="button"
              disabled={pending}
              onClick={onShowAllPaymentTypes}
              className="ml-auto flex min-h-11 items-center gap-0.5 px-1 text-[11px] text-muted-foreground disabled:opacity-60"
            >
              更多支付方式
              <ChevronRight className="size-3" aria-hidden />
            </button>
          ) : null}
          {channelsLoaded && paymentTypes.length === 0 ? (
            <span className="text-xs text-muted-foreground">暂时用不了，稍后再试</span>
          ) : null}
        </div>
        <Button
          disabled={payDisabled}
          onClick={onPayClick}
          className={cn(
            'h-12 w-full rounded-full text-sm font-bold',
            payHighlighted
              ? 'bg-primary text-primary-foreground'
              : 'bg-secondary text-muted-foreground'
          )}
        >
          {buttonLabel}
        </Button>
      </div>
    </div>
  );
}
