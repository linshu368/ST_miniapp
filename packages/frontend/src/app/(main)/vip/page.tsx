'use client';

import { usePageReady } from '@/lib/perf/page-ready';
import { Suspense, useCallback, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type VipPlan } from '@miniapp/shared';

import { VipBenefitArt, VipDailyBenefits } from '@/components/vip/vip-benefit-art';
import { VipMonthlyPlanSection } from '@/components/vip/vip-monthly-plan-section';
import { useLiveRenewal } from '@/components/vip/renewal-countdown';
import { Button } from '@/components/ui/button';
import { VipCheckoutFooter } from '@/components/vip/vip-checkout-footer';
import { ContinuePaymentDialog } from '@/components/payment/continue-payment-dialog';
import { PaymentSupportHint } from '@/components/payment/payment-support-hint';
import { TelegramVpnNoticeDialog } from '@/components/payment/telegram-vpn-notice-dialog';
import {
  parsePreferredPaymentType,
  useCheckoutPaymentType,
} from '@/hooks/use-checkout-payment-type';
import { useIsGuest } from '@/lib/auth/session';
import { usePaymentRetryGuard, useSlowPendingHint } from '@/lib/payment/use-payment-retry-guard';
import { markTelegramVpnNoticeConfirmed } from '@/lib/payment/open-storage';
import { ApiClientError } from '@/lib/api/client';
import {
  formatYuanShort,
  resolveCheckoutCreateError,
  safePaymentReturnTo,
} from '@/lib/utils/payment';
import { useCreatePaymentOrderMutation, usePaymentPlansQuery } from '@/lib/api/payment';
import { useVipStatusQuery } from '@/lib/api/vip';
import type { LiveRenewal } from '@/lib/vip/renewal';
import { openCreatedPayment } from '@/lib/payment/open-created-payment';
import { currentClientSurface } from '@/lib/policy/defaults';
import { useHaptic, useTelegramBackButton } from '@/lib/telegram';
import { feedbackAfterPaint, startAction } from '@/lib/perf/action-tracker';
import { trackPaymentOrderCreate } from '@/lib/perf/payment-timing';
import {
  formatDiscountLabel,
  resolveCheckoutSelection,
  selectionKey,
  vipMembershipSummary,
} from '@/lib/vip/presentation';

export default function VipPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-[100dvh] items-center justify-center text-sm text-muted-foreground">
          正在加载会员权益…
        </div>
      }
    >
      <VipPageContent />
    </Suspense>
  );
}

function VipPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const returnTo = safePaymentReturnTo(searchParams.get('returnTo')) ?? '/vip';
  const goBack = useCallback(() => router.back(), [router]);
  useTelegramBackButton(goBack);
  const { impact, notification, whisper } = useHaptic();
  const plansQuery = usePaymentPlansQuery({ priority: 'critical' });
  const vipQuery = useVipStatusQuery({ priority: 'critical' });
  usePageReady(
    '/vip',
    plansQuery.data !== undefined &&
      vipQuery.data !== undefined &&
      !plansQuery.isError &&
      !vipQuery.isError,
    false,
    plansQuery.isError || vipQuery.isError
  );
  const createOrder = useCreatePaymentOrderMutation();
  const [vpnNoticeOpen, setVpnNoticeOpen] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const submitLock = useRef(false);

  // VIP 只有月卡：商品展示与下单都只认发布中的月卡。
  const monthlyPlan = plansQuery.data?.vip_plans?.find((plan) => plan.id === 'month');
  const paymentChannels = plansQuery.data?.payment_channels;
  const checkout = useCheckoutPaymentType(
    paymentChannels,
    parsePreferredPaymentType(searchParams.get('payment_type'))
  );
  const { paymentType, setPaymentType, paymentTypes, showAllPaymentTypes } = checkout;
  const paymentAvailable = paymentTypes.includes(paymentType);
  const isGuest = useIsGuest();
  const retryGuard = usePaymentRetryGuard({
    enabled: !isGuest,
    productType: 'vip',
    productId: monthlyPlan?.id,
    paymentType,
    returnTo,
  });
  const { guardPay, skipVpnNotice } = retryGuard;
  const slowCreating = useSlowPendingHint(createOrder.isPending);
  const selection = resolveCheckoutSelection({
    selectedKey: monthlyPlan ? selectionKey('vip', monthlyPlan.id) : null,
    creditPlans: [],
    vipPlans: monthlyPlan ? [monthlyPlan] : [],
  });
  const renewal = useActiveRenewal(vipQuery);
  const benefits = vipQuery.data?.benefits;
  const discountLabel = formatDiscountLabel(benefits?.text_discount_rate ?? Number.NaN);
  const buttonLabel = checkoutButtonLabel({
    pending: createOrder.isPending,
    plans: plansQuery,
    monthlyPlan,
    active: vipQuery.data?.active ?? false,
    renewal,
  });

  const handleSubmit = useCallback(async () => {
    if (
      !selection ||
      selection.kind !== 'vip' ||
      !paymentAvailable ||
      plansQuery.isError ||
      createOrder.isPending ||
      submitLock.current
    )
      return;
    if (!selection.available) {
      setCheckoutError('VIP 购买暂未开放，请稍后再试。');
      return;
    }
    submitLock.current = true;
    impact('light');
    setCheckoutError(null);
    // 反馈 = 按钮进入「处理中」状态被绘制出来；下单接口耗时由请求指标覆盖。
    const submitAction = startAction('vip_create_order');
    try {
      const { result, clickedAt } = await trackPaymentOrderCreate(
        { paymentType, productType: 'vip' },
        () => {
          const creating = createOrder.mutateAsync({
            plan_id: selection.id,
            payment_type: paymentType,
          });
          feedbackAfterPaint(submitAction);
          return creating;
        }
      );
      openCreatedPayment({ router, result, returnTo, clickedAt });
    } catch (error) {
      notification('error');
      setCheckoutError(
        resolveCheckoutCreateError(error instanceof ApiClientError ? error : null).message
      );
    } finally {
      submitLock.current = false;
    }
  }, [
    selection,
    paymentAvailable,
    plansQuery.isError,
    createOrder,
    impact,
    paymentType,
    router,
    returnTo,
    notification,
  ]);

  const handlePayClick = useCallback(() => {
    if (!selection?.available || !paymentAvailable || plansQuery.isError || createOrder.isPending)
      return;
    guardPay(() => {
      if (currentClientSurface() !== 'telegram' || skipVpnNotice) return void handleSubmit();
      impact('light');
      setVpnNoticeOpen(true);
    });
  }, [
    selection,
    paymentAvailable,
    plansQuery.isError,
    createOrder.isPending,
    guardPay,
    skipVpnNotice,
    impact,
    handleSubmit,
  ]);

  const payDisabled =
    !selection ||
    !selection.available ||
    !paymentAvailable ||
    createOrder.isPending ||
    plansQuery.isError;

  return (
    <main className="mx-auto flex h-[100dvh] max-w-md flex-col bg-background text-foreground">
      <VipPageHeader onBack={goBack} />

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden px-4 pb-5 pt-4">
        <VipBenefitArt monthlyPlan={monthlyPlan} status={vipQuery.data} />
        <VipDailyBenefits
          active={vipQuery.data?.active ?? false}
          benefits={benefits}
          discountLabel={discountLabel}
        />
        <VipMonthlyPlanSection
          isLoading={plansQuery.isLoading}
          isError={plansQuery.isError}
          monthlyPlan={monthlyPlan}
          vipActive={vipQuery.data?.active ?? false}
          benefits={benefits}
          renewal={renewal}
          onRetry={() => void plansQuery.refetch()}
        />
        <VipMembershipStatus vipQuery={vipQuery} returnTo={returnTo} />
      </div>

      <VipCheckoutFooter
        checkoutError={
          slowCreating ? '正在连接支付通道，请稍候片刻，勿关闭或重复点击…' : checkoutError
        }
        supportHint={
          retryGuard.supportHintVisible ? (
            <PaymentSupportHint productType="vip" trigger="checkout" className="mb-1" />
          ) : null
        }
        paymentType={paymentType}
        paymentTypes={paymentTypes}
        visiblePaymentTypes={checkout.visiblePaymentTypes}
        hasMorePaymentTypes={checkout.hasMorePaymentTypes}
        recommendedPaymentType={checkout.recommendedPaymentType}
        channelsLoaded={checkout.channelsLoaded}
        pending={createOrder.isPending}
        payDisabled={payDisabled}
        payHighlighted={Boolean(selection?.available && paymentAvailable && !createOrder.isPending)}
        buttonLabel={buttonLabel}
        onSelectPaymentType={(type) => {
          whisper();
          setPaymentType(type);
        }}
        onShowAllPaymentTypes={() => {
          whisper();
          showAllPaymentTypes();
        }}
        onPayClick={handlePayClick}
      />

      <ContinuePaymentDialog prompt={retryGuard.prompt} />
      <TelegramVpnNoticeDialog
        open={vpnNoticeOpen}
        paymentType={paymentType}
        priceCents={renewal ? renewal.offer.price_cents : monthlyPlan?.price_cents}
        pending={createOrder.isPending}
        arrivalText="付完返回本页，会员自动生效"
        onDismiss={() => setVpnNoticeOpen(false)}
        onConfirm={() => {
          markTelegramVpnNoticeConfirmed();
          setVpnNoticeOpen(false);
          void handleSubmit();
        }}
      />
    </main>
  );
}

function VipMembershipStatus({
  vipQuery,
  returnTo,
}: {
  vipQuery: ReturnType<typeof useVipStatusQuery>;
  returnTo: string;
}) {
  const membership = vipQuery.data ? vipMembershipSummary(vipQuery.data) : null;
  return (
    <>
      {vipQuery.isLoading ? (
        <p className="text-center text-[11px] text-muted-foreground">正在确认会员状态</p>
      ) : vipQuery.isError || !membership ? (
        <button
          type="button"
          onClick={() => void vipQuery.refetch()}
          className="min-h-11 w-full text-center text-xs text-primary"
        >
          会员信息暂未加载，点击重试
        </button>
      ) : vipQuery.data?.active || vipQuery.data?.last_plan_id ? (
        <p className="text-center text-[11px] text-primary">
          {membership.title} · {membership.detail}
        </p>
      ) : null}
      <Link
        href={returnTo.startsWith('/profile/recharge') ? returnTo : '/profile/recharge'}
        className="flex min-h-11 items-center justify-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
      >
        还想补充星尘？前往星尘充值
        <ChevronRight className="size-3.5" aria-hidden />
      </Link>
    </>
  );
}

function VipPageHeader({ onBack }: { onBack: () => void }) {
  return (
    <header className="relative flex min-h-14 shrink-0 items-center justify-center border-b border-border/60 px-3 pt-[env(safe-area-inset-top)]">
      <Button
        variant="ghost"
        size="icon"
        onClick={onBack}
        className="absolute left-3 rounded-full text-muted-foreground"
        aria-label="返回"
      >
        <ChevronLeft className="h-5 w-5" aria-hidden />
      </Button>
      <h1 className="text-base font-bold">VIP 会员</h1>
    </header>
  );
}

/** 临期续费：价格、按钮跟着优惠走；到期那一刻重新取会员状态，回到原价 */
function useActiveRenewal(vipQuery: ReturnType<typeof useVipStatusQuery>): LiveRenewal | null {
  const refetchVip = vipQuery.refetch;
  const onRenewalEnded = useCallback(() => void refetchVip(), [refetchVip]);
  return useLiveRenewal(vipQuery.data?.active ? vipQuery.data.renewal_offer : null, onRenewalEnded);
}

function checkoutButtonLabel(input: {
  pending: boolean;
  plans: { isLoading: boolean; isError: boolean };
  monthlyPlan: VipPlan | undefined;
  active: boolean;
  renewal: LiveRenewal | null;
}): ReactNode {
  const { monthlyPlan, renewal } = input;
  if (input.pending) return '创建订单中…';
  if (input.plans.isLoading) return '正在读取月卡…';
  if (input.plans.isError) return '月卡没加载出来，再试一次吧';
  if (!monthlyPlan || !monthlyPlan.available) return '月卡暂未开放';
  if (!renewal)
    return `${input.active ? '续费 VIP 月卡' : '开通 VIP 月卡'} ¥${formatYuanShort(monthlyPlan.price_cents)}`;
  return (
    <>
      {renewal.label}续费 ¥{formatYuanShort(renewal.offer.price_cents)}
      <s className="ml-1.5 text-xs font-normal opacity-60">
        ¥{formatYuanShort(renewal.offer.original_price_cents)}
      </s>
    </>
  );
}
