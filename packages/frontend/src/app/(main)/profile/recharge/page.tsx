'use client';

import { Suspense, useCallback, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, ChevronLeft, Receipt } from 'lucide-react';
import { RECHARGE_PAGE_DISPLAY } from '@miniapp/shared';

import { VipEntryCard } from '@/components/vip/vip-entry-card';
import { Button } from '@/components/ui/button';
import { InsufficientCreditsDialog } from '@/components/payment/insufficient-credits-dialog';
import { RechargeBalanceSection } from '@/components/payment/recharge-balance-section';
import { RechargeFaqSection } from '@/components/payment/recharge-faq-section';
import { TelegramVpnNoticeDialog } from '@/components/payment/telegram-vpn-notice-dialog';
import { Skeleton } from '@/components/ui/skeleton';

import { cn } from '@/lib/utils';
import { FirstRechargeCard } from '@/components/payment/first-recharge-card';
import { PlanCard } from '@/components/payment/plan-card';
import { RechargePaymentTypePicker } from '@/components/payment/recharge-payment-type-picker';
import { ContinuePaymentDialog } from '@/components/payment/continue-payment-dialog';
import { PaymentSupportHint } from '@/components/payment/payment-support-hint';
import { ApiClientError } from '@/lib/api/client';
import {
  parsePreferredPaymentType,
  useCheckoutPaymentType,
} from '@/hooks/use-checkout-payment-type';
import { useIsGuest } from '@/lib/auth/session';
import { usePaymentRetryGuard, useSlowPendingHint } from '@/lib/payment/use-payment-retry-guard';
import { markTelegramVpnNoticeConfirmed } from '@/lib/payment/open-storage';
import { useInviteEntryStatusQuery } from '@/lib/api/invite';
import {
  useCreatePaymentOrderMutation,
  usePaymentPlansQuery,
  useWalletBalanceQuery,
} from '@/lib/api/payment';
import { useVipStatusQuery } from '@/lib/api/vip';
import { openCreatedPayment } from '@/lib/payment/open-created-payment';
import {
  formatNumber,
  resolveCheckoutCreateError,
  safePaymentReturnTo,
  totalCredits,
} from '@/lib/utils/payment';
import {
  feedbackAfterPaint,
  startAction,
  trackInstantInteraction,
} from '@/lib/perf/action-tracker';
import { usePageReady } from '@/lib/perf/page-ready';
import { trackPaymentOrderCreate } from '@/lib/perf/payment-timing';
import { useHaptic, useTelegramBackButton } from '@/lib/telegram';
import { currentClientSurface } from '@/lib/policy/defaults';
import {
  checkoutButtonLabel,
  resolveCheckoutSelection,
  selectionKey,
} from '@/lib/vip/presentation';

export default function RechargePage() {
  return (
    <Suspense fallback={<RechargePageSkeleton />}>
      <RechargePageContent />
    </Suspense>
  );
}

function RechargePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { whisper, impact, notification } = useHaptic();
  const returnTo = safePaymentReturnTo(searchParams.get('returnTo'));

  const goBack = useCallback(() => router.back(), [router]);
  useTelegramBackButton(goBack);

  const { data, isLoading, isError, refetch } = usePaymentPlansQuery({ priority: 'critical' });
  usePageReady('/profile/recharge', data !== undefined && !isError, false, isError);
  const vipStatus = useVipStatusQuery({ priority: 'critical' });
  const wallet = useWalletBalanceQuery();
  const createOrder = useCreatePaymentOrderMutation();
  const inviteEntry = useInviteEntryStatusQuery();
  const inviteEntryEnabled = inviteEntry.data?.entry_enabled === true;

  const goInviteCenter = useCallback(() => {
    router.push('/profile/invite');
  }, [router]);

  const [selectedKey, setSelectedKey] = useState<string | null>(() => {
    const planParam = searchParams.get('plan');
    return planParam ? selectionKey('credits', planParam) : null;
  });
  const [noticeDismissed, setNoticeDismissed] = useState(false);
  const [vpnNoticeOpen, setVpnNoticeOpen] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const submitLock = useRef(false);

  const plans = data?.plans ?? [];
  const firstRechargeOffer = data?.first_recharge_offer ?? null;
  const allCreditPlans = useMemo(
    () => (firstRechargeOffer ? [firstRechargeOffer.plan, ...plans] : plans),
    [firstRechargeOffer, plans]
  );
  const effectiveSelectedKey =
    selectedKey ??
    (firstRechargeOffer ? selectionKey('credits', firstRechargeOffer.plan.id) : null);
  const paymentChannels = data?.payment_channels;
  const checkout = useCheckoutPaymentType(
    paymentChannels,
    parsePreferredPaymentType(searchParams.get('payment_type'))
  );
  const { paymentType, setPaymentType, paymentTypes, showAllPaymentTypes } = checkout;
  const showInsufficientCreditsNotice =
    searchParams.get('reason') === 'insufficient_credits' && !!data && !noticeDismissed;
  const selection = useMemo(
    () =>
      resolveCheckoutSelection({
        selectedKey: effectiveSelectedKey,
        creditPlans: allCreditPlans,
        vipPlans: [],
      }),
    [allCreditPlans, effectiveSelectedKey]
  );

  const selectedPlan = allCreditPlans.find((plan) => plan.id === selection?.id);
  const paymentAvailable = paymentTypes.includes(paymentType);
  const isGuest = useIsGuest();
  const retryGuard = usePaymentRetryGuard({
    enabled: !isGuest,
    productType: 'credits',
    productId: selection?.kind === 'credits' ? selection.id : undefined,
    paymentType,
    returnTo,
  });
  const { guardPay, skipVpnNotice } = retryGuard;
  const slowCreating = useSlowPendingHint(createOrder.isPending);

  const handleSelectCredits = useCallback(
    (id: string) => {
      trackInstantInteraction('recharge_select_plan', '/profile/recharge');
      whisper();
      setCheckoutError(null);
      setSelectedKey(selectionKey('credits', id));
    },
    [whisper]
  );

  const openVip = () => {
    // 开通会员后仍回到充值流程，并保留原聊天回流地址；不重复弹余额不足提示。
    const rechargeReturn = returnTo
      ? `/profile/recharge?${new URLSearchParams({ returnTo })}`
      : '/profile/recharge';
    router.push(`/vip?${new URLSearchParams({ returnTo: rechargeReturn })}`);
  };

  const handleSubmit = useCallback(async () => {
    if (
      !selection ||
      selection.kind !== 'credits' ||
      !paymentAvailable ||
      isError ||
      createOrder.isPending ||
      submitLock.current
    )
      return;
    submitLock.current = true;
    impact('light');
    setCheckoutError(null);
    const submitAction = startAction('recharge_create_order');
    try {
      const { result, clickedAt } = await trackPaymentOrderCreate(
        { paymentType, productType: 'credits' },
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
      const resolved = resolveCheckoutCreateError(
        error instanceof ApiClientError ? error : null,
        true
      );
      setCheckoutError(resolved.message);
      if (resolved.resetFirstRecharge) {
        setSelectedKey(null);
        void refetch();
      }
    } finally {
      submitLock.current = false;
    }
  }, [
    selection,
    paymentAvailable,
    createOrder,
    impact,
    paymentType,
    router,
    returnTo,
    notification,
    isError,
    refetch,
  ]);

  const handlePayClick = useCallback(() => {
    if (!selection?.available || !paymentAvailable || isError || createOrder.isPending) return;
    guardPay(() => {
      if (currentClientSurface() !== 'telegram' || skipVpnNotice) return void handleSubmit();
      impact('light');
      setVpnNoticeOpen(true);
    });
  }, [
    selection,
    paymentAvailable,
    isError,
    createOrder.isPending,
    guardPay,
    skipVpnNotice,
    impact,
    handleSubmit,
  ]);

  return (
    <main
      data-app-shell="recharge"
      className="mx-auto flex h-[100dvh] max-w-md flex-col bg-background dark:bg-[#191619] text-foreground dark:text-[#f2ece5]"
    >
      <header className="grid shrink-0 grid-cols-[44px_1fr_44px] items-center px-4 pb-1 pt-[calc(env(safe-area-inset-top)+0.375rem)]">
        <Button
          variant="ghost"
          size="icon"
          onClick={goBack}
          className="-ml-2 size-11 rounded-full text-muted-foreground dark:text-[#c5bdb9] hover:bg-border/70 dark:hover:bg-white/5"
          aria-label="返回"
        >
          <ChevronLeft className="size-5" aria-hidden />
        </Button>
        <h1 className="text-center text-[15px] font-medium tracking-wide">充值星尘</h1>
        <Link
          href="/profile/orders"
          className="inline-flex min-h-11 items-center justify-end gap-1 text-[11px] text-muted-foreground dark:text-[#aba09f] hover:text-foreground dark:hover:text-[#f2ece5]"
        >
          <Receipt className="size-3.5" aria-hidden />
          订单
        </Link>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <RechargeBalanceSection
          credits={wallet.data ? (wallet.data.total_credits ?? wallet.data.credits) : null}
          isError={wallet.isError}
        />

        <section aria-label="星尘充值套餐" className="pt-5">
          <h2 className="mb-5 text-[15px] font-medium">选择星尘套餐</h2>
          {isError ? (
            <div className="flex min-h-[180px] flex-col items-center justify-center rounded-[20px] border border-border dark:border-white/10 bg-secondary dark:bg-white/[0.025] px-6 text-center">
              <AlertCircle
                className="size-6 text-muted-foreground dark:text-[#c4aaa1]"
                aria-hidden
              />
              <p className="mt-3 text-sm font-medium">充值套餐没加载出来，再试一次吧</p>
              <p className="mt-1 text-xs text-muted-foreground dark:text-[#a99b9b]">
                稍后重试，已付款的订单仍可查看
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-4 min-h-11 rounded-full"
                onClick={() => void refetch()}
              >
                重新加载
              </Button>
            </div>
          ) : isLoading ? (
            <div className="grid grid-cols-2 gap-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton
                  key={i}
                  className="h-[158px] rounded-[18px] bg-secondary dark:bg-white/5"
                />
              ))}
            </div>
          ) : plans.length === 0 ? (
            <p className="rounded-[20px] border border-border dark:border-white/10 bg-secondary dark:bg-white/[0.025] px-4 py-8 text-center text-sm text-muted-foreground dark:text-[#b0a4a2]">
              充值套餐暂未开放，请稍后再来
            </p>
          ) : (
            <div
              role="radiogroup"
              aria-label="选择星尘充值套餐"
              className={cn(
                'grid gap-x-3 gap-y-4',
                plans.length === 1 && !firstRechargeOffer ? 'grid-cols-1' : 'grid-cols-2'
              )}
            >
              {firstRechargeOffer ? (
                <FirstRechargeCard
                  offer={firstRechargeOffer}
                  selected={
                    selectionKey('credits', firstRechargeOffer.plan.id) === effectiveSelectedKey
                  }
                  selectedColor={RECHARGE_PAGE_DISPLAY.selectedPlanColor}
                  disabled={createOrder.isPending}
                  onSelect={handleSelectCredits}
                />
              ) : null}
              {plans.map((plan) => (
                <PlanCard
                  key={plan.id}
                  plan={plan}
                  selected={selectionKey('credits', plan.id) === effectiveSelectedKey}
                  selectedColor={RECHARGE_PAGE_DISPLAY.selectedPlanColor}
                  badgeColor={RECHARGE_PAGE_DISPLAY.badgeColor}
                  disabled={createOrder.isPending}
                  onSelect={handleSelectCredits}
                />
              ))}
            </div>
          )}
          {!isLoading && !isError && plans.some((plan) => plan.bonus_credits > 0) ? (
            <p className="mt-3 text-[10px] leading-5 text-muted-foreground dark:text-[#a99b9b]">
              赠送已含在到账数内。
            </p>
          ) : null}
        </section>

        <div className="mt-6">
          <VipEntryCard
            status={vipStatus.data}
            monthlyPlan={data?.vip_plans?.find((plan) => plan.id === 'month')}
            loading={vipStatus.isLoading || isLoading}
            onOpen={openVip}
            variant="recharge"
          />
        </div>

        <RechargeFaqSection inviteEntryEnabled={inviteEntryEnabled} onOpenInvite={goInviteCenter} />
      </div>

      <footer
        aria-label="充值确认"
        className="z-10 shrink-0 border-t border-border dark:border-white/[0.08] bg-card dark:bg-[#211d21] px-5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-2.5 shadow-[0_-8px_24px_#00000012]"
      >
        <CheckoutStatusNotice slowCreating={slowCreating} error={checkoutError} />
        {retryGuard.supportHintVisible ? (
          <PaymentSupportHint productType="credits" trigger="checkout" />
        ) : null}
        <RechargePaymentTypePicker
          paymentType={paymentType}
          paymentTypes={paymentTypes}
          visiblePaymentTypes={checkout.visiblePaymentTypes}
          hasMorePaymentTypes={checkout.hasMorePaymentTypes}
          recommendedPaymentType={checkout.recommendedPaymentType}
          channelsLoaded={checkout.channelsLoaded}
          disabled={createOrder.isPending}
          onSelect={(t) => {
            whisper();
            setPaymentType(t);
          }}
          onShowAll={() => {
            whisper();
            showAllPaymentTypes();
          }}
        />
        <div className="flex items-center gap-3">
          <div role="status" aria-live="polite" aria-atomic="true" className="min-w-0 flex-1">
            {selectedPlan && !isError ? (
              <>
                <p className="flex flex-wrap items-baseline gap-x-1 text-foreground dark:text-[#f0e5d8]">
                  <span className="text-[10px] text-muted-foreground dark:text-[#b2a5a4]">
                    到账
                  </span>
                  <strong className="text-[21px] font-medium tabular-nums tracking-tight">
                    {formatNumber(totalCredits(selectedPlan))}
                  </strong>
                  <span className="text-[10px] text-muted-foreground dark:text-[#b2a5a4]">
                    星尘
                  </span>
                </p>
                <p className="mt-0.5 text-[10px] leading-4 text-primary dark:text-[#baa48c]">
                  {selectedPlan.bonus_credits > 0
                    ? `含赠送 ${formatNumber(selectedPlan.bonus_credits)} 星尘`
                    : '已选星尘充值套餐'}
                </p>
              </>
            ) : (
              <>
                <p className="text-[13px] text-foreground dark:text-[#e1d6cd]">
                  {isError ? '等待套餐恢复' : '选一份星尘'}
                </p>
                <p className="mt-1 text-[10px] text-muted-foreground dark:text-[#a99b9b]">
                  确认金额后再付款
                </p>
              </>
            )}
          </div>
          <Button
            disabled={
              !selection?.available || !paymentAvailable || isError || createOrder.isPending
            }
            onClick={handlePayClick}
            className="min-h-[52px] w-auto min-w-[145px] max-w-[62%] shrink-0 whitespace-normal rounded-2xl px-5 text-[13px] font-semibold leading-5 text-[#292119] shadow-none transition-colors hover:brightness-105 disabled:bg-secondary disabled:text-muted-foreground dark:disabled:bg-[#393237] dark:disabled:text-[#968a8f] disabled:opacity-100 motion-reduce:transition-none"
            style={{
              backgroundColor:
                selection?.available && paymentAvailable && !isError && !createOrder.isPending
                  ? RECHARGE_PAGE_DISPLAY.buttonColor
                  : undefined,
            }}
          >
            {checkoutButtonLabel({
              pending: createOrder.isPending,
              selection,
              vipActive: false,
              creditsButtonText: RECHARGE_PAGE_DISPLAY.buttonText,
            })}
          </Button>
        </div>
      </footer>
      <InsufficientCreditsDialog
        open={showInsufficientCreditsNotice}
        notice={data?.insufficient_credits_notice}
        onDismiss={() => setNoticeDismissed(true)}
      />
      <ContinuePaymentDialog prompt={retryGuard.prompt} />
      <TelegramVpnNoticeDialog
        open={vpnNoticeOpen}
        paymentType={paymentType}
        priceCents={selectedPlan?.price_cents}
        pending={createOrder.isPending}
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

function CheckoutStatusNotice({
  slowCreating,
  error,
}: {
  slowCreating: boolean;
  error: string | null;
}) {
  if (slowCreating) {
    return (
      <p role="status" className="pb-2 text-[12px] leading-5 text-muted-foreground">
        正在连接支付通道，请稍候片刻，勿关闭或重复点击…
      </p>
    );
  }
  if (!error) return null;
  return (
    <p role="alert" className="pb-2 text-[12px] leading-5 text-destructive dark:text-[#e9a9a3]">
      {error}
    </p>
  );
}

function RechargePageSkeleton() {
  return (
    <main className="mx-auto flex h-[100dvh] max-w-md flex-col bg-background text-foreground">
      <header className="flex shrink-0 items-center gap-2 px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)]">
        <Skeleton className="h-8 w-8 rounded-full bg-card" />
        <Skeleton className="h-5 w-24 rounded bg-card" />
      </header>
      <div className="flex flex-1 flex-col gap-3 px-4 py-8">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[68px] rounded-xl border border-border bg-card" />
        ))}
      </div>
    </main>
  );
}
