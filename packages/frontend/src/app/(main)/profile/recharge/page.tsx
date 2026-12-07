'use client';

import { Suspense, useCallback, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Gem,
  Receipt,
  Check,
  MessageCircle,
  Sparkles,
} from 'lucide-react';
import { RECHARGE_PAGE_DISPLAY, type CreatePaymentOrderData } from '@miniapp/shared';

import { AlipayIcon, WeChatPayIcon } from '@/components/icons';
import { VipEntryCard } from '@/components/vip/vip-entry-card';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';

import { cn } from '@/lib/utils';
import { FirstRechargeCard } from '@/components/payment/first-recharge-card';
import { PlanCard } from '@/components/payment/plan-card';
import { RecommendBadge } from '@/components/payment/recommend-badge';
import { ApiClientError } from '@/lib/api/client';
import { useCheckoutPaymentType } from '@/hooks/use-checkout-payment-type';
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
  paymentTypeLabel,
  safePaymentReturnTo,
  totalCredits,
} from '@/lib/utils/payment';
import { feedbackAfterPaint, startAction } from '@/lib/perf/action-tracker';
import { usePageReady } from '@/lib/perf/page-ready';
import { useHaptic, useTelegramBackButton } from '@/lib/telegram';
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

  const { data, isLoading, isError, refetch } = usePaymentPlansQuery();
  usePageReady('/profile/recharge', data !== undefined && !isError, false, isError);
  const vipStatus = useVipStatusQuery();
  const wallet = useWalletBalanceQuery();
  const createOrder = useCreatePaymentOrderMutation();
  const inviteEntry = useInviteEntryStatusQuery();
  const inviteEntryEnabled = inviteEntry.data?.entry_enabled === true;

  const goInviteCenter = useCallback(() => {
    router.push('/profile/invite');
  }, [router]);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [noticeDismissed, setNoticeDismissed] = useState(false);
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
  const {
    paymentType,
    setPaymentType,
    paymentTypes,
    visiblePaymentTypes,
    hasMorePaymentTypes,
    showAllPaymentTypes,
    recommendAlipay,
  } = useCheckoutPaymentType(paymentChannels);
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

  const handleSelectCredits = useCallback(
    (id: string) => {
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

  const launchPayment = useCallback(
    (result: CreatePaymentOrderData) => openCreatedPayment({ router, result, returnTo }),
    [returnTo, router]
  );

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
    // 反馈 = 按钮进入「处理中」状态被绘制出来；下单接口本身的耗时由请求指标覆盖。
    const submitAction = startAction('recharge_create_order');
    try {
      const creating = createOrder.mutateAsync({
        plan_id: selection.id,
        payment_type: paymentType,
      });
      feedbackAfterPaint(submitAction);
      const result = await creating;
      launchPayment(result);
    } catch (error) {
      notification('error');
      if (
        error instanceof ApiClientError &&
        (error.code === 'FIRST_RECHARGE_INELIGIBLE' || error.code === 'PAYMENT_CHANNEL_DISABLED')
      ) {
        setCheckoutError(error.message);
        if (error.code === 'FIRST_RECHARGE_INELIGIBLE') {
          setSelectedKey(null);
          void refetch();
        }
      } else {
        setCheckoutError('订单没创建成功，再试一次吧。');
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
    launchPayment,
    notification,
    isError,
    refetch,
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
        <section
          aria-label="当前星尘余额"
          className="relative flex min-h-[132px] items-center justify-between gap-4 border-b border-border dark:border-white/[0.07] py-5"
        >
          <div className="relative z-10 min-w-0">
            <p className="text-[11px] tracking-[0.08em] text-muted-foreground dark:text-[#b0a4a2]">
              我的星尘
            </p>
            <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="text-[38px] font-medium leading-[46px] tabular-nums tracking-[-0.045em]">
                {wallet.data ? formatNumber(wallet.data.total_credits ?? wallet.data.credits) : '—'}
              </span>
              <span className="text-[11px] text-muted-foreground dark:text-[#b0a4a2]">
                可用余额
              </span>
            </p>
            {wallet.isError ? (
              <p className="mt-1 text-[11px] leading-5 text-muted-foreground dark:text-[#a99b9b]">
                余额暂未获取，可稍后在订单中查看到账
              </p>
            ) : null}
          </div>
          <div
            aria-hidden
            className="pointer-events-none relative grid size-[76px] shrink-0 place-items-center rounded-full border border-primary/[0.12] dark:border-[#d7bd96]/[0.12] bg-[radial-gradient(ellipse_at_center,#baa58418,transparent_70%)]"
          >
            <div className="absolute inset-2 rounded-full border border-primary/[0.07] dark:border-[#d7bd96]/[0.07]" />
            <Gem
              className="size-9 -rotate-12 text-primary/70 dark:text-[#d7bd96]/70"
              strokeWidth={0.8}
            />
            <span className="absolute right-2 top-2 size-1 rounded-full bg-primary/60 dark:bg-[#e6d3b8]/60" />
          </div>
        </section>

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
              赠送已含在到账数内，可用于轻量模型对话。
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

        <section
          aria-label="充值说明"
          className="mt-5 divide-y divide-border dark:divide-white/[0.06] text-[11px] text-muted-foreground dark:text-[#ad9fa0]"
        >
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:focus-visible:ring-[#d7bfa1] [&::-webkit-details-marker]:hidden">
              星尘和 VIP 有什么区别？
              <ChevronRight
                className="size-3.5 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
                aria-hidden
              />
            </summary>
            <p className="pb-4 leading-6">
              星尘用于对话与生成等功能；VIP
              提供会员专属权益。充值和开通会员可以搭配使用，本次只购买你选择的星尘套餐。
            </p>
          </details>
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:focus-visible:ring-[#d7bfa1] [&::-webkit-details-marker]:hidden">
              付款后，星尘什么时候到账？
              <ChevronRight
                className="size-3.5 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
                aria-hidden
              />
            </summary>
            <p className="pb-4 leading-6">
              {RECHARGE_PAGE_DISPLAY.pendingArrivalHint}
              。可在右上角「订单」查看进度；如遇到问题，可以联系在线客服。
            </p>
          </details>
        </section>
        <div className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-muted-foreground dark:text-[#ad9fa0]">
          <Link
            href="/profile/support"
            className="inline-flex min-h-11 items-center gap-1.5 hover:text-primary dark:hover:text-[#e6d3b8]"
          >
            <MessageCircle className="size-3.5" aria-hidden />
            充值遇到问题？联系客服
          </Link>
          {inviteEntryEnabled ? (
            <button
              type="button"
              onClick={goInviteCenter}
              className="inline-flex min-h-11 items-center gap-1 hover:text-primary dark:hover:text-[#e6d3b8]"
            >
              邀请得星尘
              <ChevronRight className="size-3" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      <footer
        aria-label="充值确认"
        className="z-10 shrink-0 border-t border-border dark:border-white/[0.08] bg-card dark:bg-[#211d21] px-5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-2.5 shadow-[0_-8px_24px_#00000012]"
      >
        {checkoutError ? (
          <p
            role="alert"
            className="pb-2 text-[12px] leading-5 text-destructive dark:text-[#e9a9a3]"
          >
            {checkoutError}
          </p>
        ) : null}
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
                  disabled={createOrder.isPending}
                  onClick={() => {
                    whisper();
                    setPaymentType(t);
                  }}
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
                  {t === 'alipay' && recommendAlipay ? <RecommendBadge /> : null}
                  {active ? (
                    <Check className="ml-0.5 size-3 text-primary dark:text-[#d8c1a2]" aria-hidden />
                  ) : null}
                </button>
              );
            })}
            {hasMorePaymentTypes ? (
              <button
                type="button"
                disabled={createOrder.isPending}
                onClick={() => {
                  whisper();
                  showAllPaymentTypes();
                }}
                className="flex min-h-11 items-center gap-0.5 px-1 text-[11px] text-muted-foreground disabled:opacity-60 dark:text-[#a99b9b]"
              >
                更多支付方式
                <ChevronRight className="size-3" aria-hidden />
              </button>
            ) : null}
            {paymentTypes.length === 0 ? (
              <span className="text-xs text-muted-foreground dark:text-[#b2a5a4]">
                暂时用不了，稍后再试
              </span>
            ) : null}
          </div>
        </div>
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
            onClick={() => void handleSubmit()}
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
      <Dialog
        open={showInsufficientCreditsNotice}
        onOpenChange={(open) => {
          if (open) return;
          setNoticeDismissed(true);
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-2xl border-border bg-popover text-popover-foreground">
          <DialogHeader className="items-center text-center">
            <div
              className="mb-2 flex h-12 w-12 items-center justify-center rounded-full"
              style={{
                color: RECHARGE_PAGE_DISPLAY.balanceColor,
                backgroundColor: `${RECHARGE_PAGE_DISPLAY.balanceColor}26`,
              }}
            >
              <Sparkles className="h-6 w-6" aria-hidden />
            </div>
            <DialogTitle>星尘不足</DialogTitle>
            <DialogDescription className="pt-1 leading-6 text-muted-foreground">
              {data?.insufficient_credits_notice}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
            <DialogClose asChild>
              <Button
                className="w-full rounded-xl font-bold text-primary-foreground"
                style={{ backgroundColor: RECHARGE_PAGE_DISPLAY.buttonColor }}
              >
                选择套餐
              </Button>
            </DialogClose>
            {inviteEntryEnabled ? (
              <Button
                variant="outline"
                className="w-full rounded-xl border-rose/40 bg-transparent font-bold text-rose hover:bg-rose/10 hover:text-rose"
                onClick={() => {
                  // PRD：关闭当前提示并直接进入邀请中心
                  setNoticeDismissed(true);
                  goInviteCenter();
                }}
              >
                邀请好友得星尘
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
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
