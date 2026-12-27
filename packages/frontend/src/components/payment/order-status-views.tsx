'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react';
import type { PaymentOrder } from '@miniapp/shared';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { recordPaymentGuidance } from '@/lib/perf/payment-guidance-events';
import {
  formatCountdown,
  formatNumber,
  formatYuanShort,
  paymentTypeLabel,
} from '@/lib/utils/payment';
import { isVipOrder, orderBenefitLabel } from '@/lib/vip/presentation';
import { PAYMENT_SUPPORT_PATH } from './payment-support-hint';

export function PendingView({
  order,
  remaining,
  canReopenPayment,
  retrying = false,
  retryError = null,
  onReopenPayment,
  onBack,
  arrivalHint,
  guidance,
}: {
  order: PaymentOrder;
  remaining: number;
  canReopenPayment: boolean;
  retrying?: boolean;
  retryError?: string | null;
  onReopenPayment: () => void;
  onBack: () => void;
  arrivalHint: string;
  guidance?: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col items-center gap-6 pt-6">
      <div className="relative flex h-24 w-24 items-center justify-center">
        <div className="absolute inset-0 animate-ping rounded-full bg-primary/20" aria-hidden />
        <div className="relative flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-primary to-rose-fill text-primary-foreground shadow-lg shadow-[0_10px_30px_hsl(var(--glow)/0.4)]">
          <Loader2 className="h-8 w-8 animate-spin" aria-hidden />
        </div>
      </div>

      <div className="text-center">
        <h1 className="text-xl font-bold">正在等待支付</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {isVipOrder(order) ? '支付成功后会员时长会自动生效' : arrivalHint}
        </p>
      </div>

      <div className="w-full rounded-2xl border border-border bg-card p-5">
        <Row label="实付金额" value={`¥ ${formatYuanShort(order.amount_cents)}`} bold />
        <Row label={isVipOrder(order) ? '将获得' : '将到账'} value={orderBenefitLabel(order)} />
        <Row label="支付方式" value={paymentTypeLabel(order.payment_type)} />
        <Row
          label="订单号"
          value={<span className="font-mono text-[11px] text-muted-foreground">{order.id}</span>}
        />
        <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Clock className="h-3 w-3" aria-hidden /> 订单剩余
          </span>
          <span
            className={cn(
              'font-mono text-sm tabular-nums',
              remaining < 60 ? 'text-destructive' : 'text-foreground'
            )}
          >
            {formatCountdown(remaining)}
          </span>
        </div>
      </div>

      {retryError ? (
        <div className="w-full rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-center text-xs text-destructive">
          {retryError}
        </div>
      ) : null}

      {canReopenPayment ? (
        <Button
          disabled={retrying}
          onClick={onReopenPayment}
          className="h-12 w-full rounded-xl bg-primary font-bold text-primary-foreground shadow-lg shadow-[0_10px_30px_hsl(var(--glow)/0.4)] hover:opacity-90 border-0 disabled:opacity-60"
        >
          {retrying ? '正在获取新支付页…' : '继续支付'}
        </Button>
      ) : null}

      {guidance}

      <Button
        variant="outline"
        onClick={onBack}
        className="h-11 w-full rounded-xl border-border text-muted-foreground hover:bg-secondary"
      >
        暂不支付，返回星尘商店
      </Button>

      <div className="text-center text-[11px] text-muted-foreground/70">
        支付完成后会自动跳转；若未自动跳转请稍候
      </div>
    </div>
  );
}

export function CompletedView({
  order,
  onHome,
  onOrders,
}: {
  order: PaymentOrder;
  onHome: () => void;
  onOrders: () => void;
}) {
  const total = order.credits_amount + order.bonus_credits;
  return (
    <div className="flex flex-1 flex-col items-center gap-6 pt-8">
      <div className="relative flex h-24 w-24 items-center justify-center">
        <div className="absolute inset-0 rounded-full bg-success/15" aria-hidden />
        <div className="relative flex h-20 w-20 items-center justify-center rounded-full bg-success text-primary-foreground shadow-lg shadow-success/30">
          <CheckCircle2 className="h-10 w-10" aria-hidden />
        </div>
      </div>

      <div className="text-center">
        <h1 className="text-2xl font-bold">支付成功</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {isVipOrder(order) ? '会员已生效' : '星尘已到账'}
        </p>
      </div>

      <div className="flex flex-col items-center gap-1">
        <span className="text-xs text-muted-foreground">
          {isVipOrder(order) ? '本次获得' : '本次到账'}
        </span>
        <div className="px-6 text-center text-lg font-black text-foreground">
          {isVipOrder(order) ? (
            orderBenefitLabel(order)
          ) : (
            <span className="flex items-baseline justify-center gap-1">
              <span className="bg-gradient-to-b from-foreground to-primary bg-clip-text text-4xl font-black text-transparent">
                +{formatNumber(total)}
              </span>
              <span className="text-xs text-muted-foreground">星尘</span>
            </span>
          )}
        </div>
        {!isVipOrder(order) && order.bonus_credits > 0 ? (
          <span className="rounded border border-rose/50 bg-rose/10 px-2 py-0.5 text-[10px] font-bold text-rose">
            含赠送 {formatNumber(order.bonus_credits)}
          </span>
        ) : null}
      </div>

      <div className="w-full rounded-2xl border border-border bg-card p-5">
        <Row label="实付金额" value={`¥ ${formatYuanShort(order.amount_cents)}`} bold />
        <Row label="支付方式" value={paymentTypeLabel(order.payment_type)} />
        <Row
          label="订单号"
          value={<span className="font-mono text-[11px] text-muted-foreground">{order.id}</span>}
        />
        {order.provider_transaction_id ? (
          <Row
            label="渠道流水"
            value={
              <span className="font-mono text-[11px] text-muted-foreground">
                {order.provider_transaction_id}
              </span>
            }
          />
        ) : null}
      </div>

      <div className="mt-auto flex w-full gap-3 pt-6">
        <Button
          variant="outline"
          onClick={onOrders}
          className="flex-1 h-11 rounded-xl border-border text-muted-foreground hover:bg-secondary"
        >
          查看订单
        </Button>
        <Button
          onClick={onHome}
          className="flex-1 h-11 rounded-xl bg-primary font-bold text-primary-foreground shadow-lg shadow-[0_10px_30px_hsl(var(--glow)/0.3)] hover:opacity-90 border-0"
        >
          继续探索
        </Button>
      </div>
    </div>
  );
}

export function TerminalView({
  order,
  onRetry,
  onSwitchChannel,
  switchChannelLabel,
  onBack,
}: {
  order: PaymentOrder;
  onRetry: () => void;
  onSwitchChannel?: () => void;
  switchChannelLabel?: string;
  onBack: () => void;
}) {
  const isExpired = order.status === 'expired';
  return (
    <div className="flex flex-1 flex-col items-center gap-6 pt-8">
      <div className="flex h-20 w-20 items-center justify-center rounded-full bg-secondary text-muted-foreground">
        <XCircle className="h-10 w-10" aria-hidden />
      </div>
      <div className="text-center">
        <h1 className="text-xl font-bold">{isExpired ? '订单已过期' : '支付失败'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {isExpired ? '未在 15 分钟内完成支付，可以重新下单' : '请返回重新发起支付'}
        </p>
      </div>
      <div className="w-full rounded-2xl border border-border bg-card p-5">
        <Row label="订单金额" value={`¥ ${formatYuanShort(order.amount_cents)}`} bold />
        <Row label="支付方式" value={paymentTypeLabel(order.payment_type)} />
        <Row
          label="订单号"
          value={<span className="font-mono text-[11px] text-muted-foreground">{order.id}</span>}
        />
      </div>
      <Button
        onClick={onRetry}
        className="h-11 w-full rounded-xl bg-primary font-bold text-primary-foreground shadow-lg shadow-[0_10px_30px_hsl(var(--glow)/0.3)] hover:opacity-90 border-0"
      >
        重新下单
      </Button>
      {onSwitchChannel && switchChannelLabel ? (
        <Button
          variant="outline"
          onClick={onSwitchChannel}
          className="h-11 w-full rounded-xl border-border text-foreground hover:bg-secondary"
        >
          {switchChannelLabel}
        </Button>
      ) : null}
      <Button
        variant="outline"
        onClick={onBack}
        className="h-11 w-full rounded-xl border-border text-muted-foreground hover:bg-secondary"
      >
        返回星尘商店
      </Button>
      <Link
        href={PAYMENT_SUPPORT_PATH}
        onClick={() =>
          recordPaymentGuidance({
            action: 'contact_support',
            trigger: 'terminal',
            paymentType: order.payment_type,
            productType: order.product_type ?? 'credits',
          })
        }
        className="inline-flex min-h-11 items-center text-[12px] text-muted-foreground underline-offset-4 hover:underline"
      >
        付款遇到问题？联系客服
      </Link>
    </div>
  );
}

function Row({
  label,
  value,
  bold = false,
}: {
  label: string;
  value: React.ReactNode;
  bold?: boolean;
}) {
  return (
    <div className="flex items-center justify-between py-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={cn('text-sm text-foreground/90', bold && 'font-bold text-foreground')}>
        {value}
      </span>
    </div>
  );
}
