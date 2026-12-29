'use client';

import { Check, Crown, Sparkles, X } from 'lucide-react';
import {
  RECHARGE_PAGE_DISPLAY,
  type FirstRechargeOffer,
  type PaymentPlan,
  type PaymentType,
  type VipPlan,
} from '@miniapp/shared';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { FirstRechargeCard } from '@/components/payment/first-recharge-card';
import { PaymentSupportHint } from '@/components/payment/payment-support-hint';
import { RechargePaymentTypePicker } from '@/components/payment/recharge-payment-type-picker';
import type { useCheckoutPaymentType } from '@/hooks/use-checkout-payment-type';
import { cn } from '@/lib/utils';
import { formatNumber, formatYuanShort, paymentTypeLabel, totalCredits } from '@/lib/utils/payment';
import { selectionKey, type CheckoutSelection } from '@/lib/vip/presentation';

export function SheetHeaderSection({
  characterName,
  characterAvatarUrl,
  requiredCredits,
  onClose,
}: {
  characterName?: string;
  characterAvatarUrl?: string | null;
  requiredCredits?: number;
  onClose: () => void;
}) {
  const title = characterName
    ? `补充星尘，继续和「${characterName}」对话`
    : '补充星尘，立即继续对话';
  const reqText =
    typeof requiredCredits === 'number' && requiredCredits > 0
      ? `本轮需 ${requiredCredits} 星尘 · `
      : '';

  return (
    <div className="flex items-start gap-3">
      <Avatar className="size-11 border border-border dark:border-white/15">
        {characterAvatarUrl ? (
          <AvatarImage
            src={characterAvatarUrl}
            alt={characterName ?? ''}
            className="object-cover"
          />
        ) : null}
        <AvatarFallback className="bg-primary/15 text-primary dark:bg-[#3a2f24] dark:text-[#f0d3a2]">
          <Sparkles className="size-5" aria-hidden />
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <SheetTitle className="text-[15px] font-semibold leading-5 text-foreground dark:text-[#f6eee3]">
          {title}
        </SheetTitle>
        <SheetDescription className="mt-1 text-[12px] leading-4 text-muted-foreground dark:text-[#b6a9a6]">
          {reqText}刚才输入的内容已保留，支付完成后可直接发送
        </SheetDescription>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="关闭"
        className="-mr-1 -mt-1 grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-border/50 dark:text-[#aba09f] dark:hover:bg-white/5"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

export function PrimaryCreditOption({
  offer,
  fallbackPlan,
  selection,
  disabled,
  onSelect,
}: {
  offer: FirstRechargeOffer | null;
  fallbackPlan: PaymentPlan | null;
  selection: CheckoutSelection | null;
  disabled: boolean;
  onSelect: (key: string) => void;
}) {
  if (offer) {
    return (
      <FirstRechargeCard
        offer={offer}
        selected={selection?.kind === 'credits' && selection.id === offer.plan.id}
        selectedColor={RECHARGE_PAGE_DISPLAY.selectedPlanColor}
        disabled={disabled}
        onSelect={(planId) => onSelect(selectionKey('credits', planId))}
      />
    );
  }
  if (!fallbackPlan) return null;
  const selected = selection?.kind === 'credits' && selection.id === fallbackPlan.id;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={() => onSelect(selectionKey('credits', fallbackPlan.id))}
      className={cn(
        'flex w-full items-center justify-between rounded-[18px] border p-4 text-left transition-colors disabled:opacity-60',
        selected
          ? 'border-[#d7bfa1] bg-[linear-gradient(135deg,rgba(215,180,128,0.16),rgba(215,180,128,0.04))]'
          : 'border-border dark:border-white/12 bg-secondary/60 dark:bg-white/[0.03]'
      )}
    >
      <div>
        <div className="flex items-baseline gap-1.5">
          <span className="text-[24px] font-semibold leading-none tabular-nums">
            {formatNumber(totalCredits(fallbackPlan))}
          </span>
          <span className="text-xs text-muted-foreground">星尘</span>
        </div>
        <p className="mt-1 text-[12px] text-muted-foreground">
          {fallbackPlan.bonus_credits > 0
            ? `含赠送 ${formatNumber(fallbackPlan.bonus_credits)} 星尘 · 即刻到账`
            : '入门补充包 · 旗舰模型可用'}
        </p>
      </div>
      <div className="flex items-center gap-2.5">
        <span className="text-[20px] font-semibold tabular-nums">
          ¥{formatYuanShort(fallbackPlan.price_cents)}
        </span>
        <RadioIndicator selected={selected} />
      </div>
    </button>
  );
}

export function VipQuickOption({
  plan,
  selected,
  disabled,
  onSelect,
}: {
  plan: VipPlan;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const bonusTotal = plan.bonus_credits + (plan.bonus_main_credits ?? 0);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'flex w-full items-center justify-between gap-3 rounded-[18px] border px-4 py-3.5 text-left transition-colors disabled:opacity-60',
        selected
          ? 'border-[#d7bfa1] bg-[linear-gradient(135deg,rgba(215,180,128,0.16),rgba(215,180,128,0.05))]'
          : 'border-border dark:border-white/12 bg-secondary/50 dark:bg-white/[0.025] hover:border-primary/40'
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <Crown className="size-3.5 text-[#d7ac78]" aria-hidden />
          <span className="text-[14px] font-semibold text-foreground dark:text-[#f6eee3]">
            VIP {plan.title}（{plan.duration_days} 天）
          </span>
          {bonusTotal > 0 ? (
            <span className="rounded-full bg-primary/15 dark:bg-[#3a2f24] px-2 py-0.5 text-[10px] font-medium text-primary dark:text-[#f0d3a2]">
              立赠 {formatNumber(bonusTotal)} 星尘
            </span>
          ) : null}
        </div>
        <p className="mt-1 truncate text-[11px] text-muted-foreground dark:text-[#b6a9a6]">
          {plan.description ?? '开通立享免费畅聊特权 + 专属星尘加赠'}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2.5">
        <span className="text-[19px] font-semibold tabular-nums text-foreground dark:text-[#f6eee3]">
          ¥{formatYuanShort(plan.price_cents)}
        </span>
        <RadioIndicator selected={selected} />
      </div>
    </button>
  );
}

function RadioIndicator({ selected }: { selected: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-4 shrink-0 place-items-center rounded-full border',
        selected ? 'text-[#211c18]' : 'border-border dark:border-white/25'
      )}
      style={
        selected
          ? {
              backgroundColor: RECHARGE_PAGE_DISPLAY.selectedPlanColor,
              borderColor: RECHARGE_PAGE_DISPLAY.selectedPlanColor,
            }
          : undefined
      }
    >
      {selected ? <Check className="size-3" /> : null}
    </span>
  );
}

function buildQuickPayLabel(input: {
  pending: boolean;
  selection: CheckoutSelection | null;
  paymentType: PaymentType;
}): string {
  if (input.pending) return '正在拉起支付…';
  if (!input.selection) return '请选择套餐';
  const channel = paymentTypeLabel(input.paymentType);
  const price = formatYuanShort(input.selection.priceCents);
  if (input.selection.kind === 'vip') {
    return `${channel}支付 ¥${price}，开通 VIP 畅聊`;
  }
  return `${channel}支付 ¥${price}，继续对话`;
}

export function SheetCheckoutFooter({
  checkout,
  paymentType,
  paymentTypes,
  paymentAvailable,
  selection,
  isError,
  pending,
  slowCreating,
  checkoutError,
  supportHintVisible,
  productType,
  onSelectPaymentType,
  onShowAllPaymentTypes,
  onPayClick,
  onViewAllPlans,
}: {
  checkout: ReturnType<typeof useCheckoutPaymentType>;
  paymentType: PaymentType;
  paymentTypes: PaymentType[];
  paymentAvailable: boolean;
  selection: CheckoutSelection | null;
  isError: boolean;
  pending: boolean;
  slowCreating: boolean;
  checkoutError: string | null;
  supportHintVisible: boolean;
  productType: 'credits' | 'vip';
  onSelectPaymentType: (type: PaymentType) => void;
  onShowAllPaymentTypes: () => void;
  onPayClick: () => void;
  onViewAllPlans: () => void;
}) {
  const canPay = Boolean(selection?.available && paymentAvailable && !isError && !pending);
  return (
    <div className="mt-4 border-t border-border/70 dark:border-white/[0.08] pt-3">
      {slowCreating ? (
        <p role="status" className="pb-2 text-[12px] leading-5 text-muted-foreground">
          正在连接支付通道，请稍候片刻，勿关闭或重复点击…
        </p>
      ) : checkoutError ? (
        <p role="alert" className="pb-2 text-[12px] leading-5 text-destructive dark:text-[#e9a9a3]">
          {checkoutError}
        </p>
      ) : null}
      {supportHintVisible ? (
        <PaymentSupportHint productType={productType} trigger="checkout" />
      ) : null}
      <RechargePaymentTypePicker
        paymentType={paymentType}
        paymentTypes={paymentTypes}
        visiblePaymentTypes={checkout.visiblePaymentTypes}
        hasMorePaymentTypes={checkout.hasMorePaymentTypes}
        recommendedPaymentType={checkout.recommendedPaymentType}
        channelsLoaded={checkout.channelsLoaded}
        disabled={pending}
        onSelect={onSelectPaymentType}
        onShowAll={onShowAllPaymentTypes}
      />
      <Button
        disabled={!canPay}
        onClick={onPayClick}
        className="min-h-[50px] w-full rounded-2xl text-[15px] font-bold text-[#292119] shadow-none transition-colors hover:brightness-105 disabled:bg-secondary disabled:text-muted-foreground dark:disabled:bg-[#393237] dark:disabled:text-[#968a8f]"
        style={{ backgroundColor: canPay ? RECHARGE_PAGE_DISPLAY.buttonColor : undefined }}
      >
        {buildQuickPayLabel({ pending, selection, paymentType })}
      </Button>
      <button
        type="button"
        onClick={onViewAllPlans}
        className="mx-auto mt-2 block min-h-9 px-4 text-[12px] text-muted-foreground hover:text-foreground dark:text-[#9e9296] dark:hover:text-[#f2ece5]"
      >
        查看全部星尘套餐 →
      </button>
    </div>
  );
}
