'use client';

import { usePageReady } from '@/lib/perf/page-ready';
import { Suspense, useCallback, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, ChevronLeft, ChevronRight } from 'lucide-react';
import { type PaymentType, type VipPlan } from '@miniapp/shared';

import { VipBenefitArt, VipDailyBenefits } from '@/components/vip/vip-benefit-art';
import { VipMonthlyPlanSection } from '@/components/vip/vip-monthly-plan-section';
import { useLiveRenewal } from '@/components/vip/renewal-countdown';
import { Button } from '@/components/ui/button';
import { AlipayIcon, WeChatPayIcon } from '@/components/icons';
import { RecommendBadge } from '@/components/payment/recommend-badge';
import { TelegramVpnNoticeDialog } from '@/components/payment/telegram-vpn-notice-dialog';
import { useCheckoutPaymentType } from '@/hooks/use-checkout-payment-type';
import { ApiClientError } from '@/lib/api/client';
import { formatYuanShort, safePaymentReturnTo } from '@/lib/utils/payment';
import { useCreatePaymentOrderMutation, usePaymentPlansQuery } from '@/lib/api/payment';
import { useVipStatusQuery } from '@/lib/api/vip';
import type { LiveRenewal } from '@/lib/vip/renewal';
import { openCreatedPayment } from '@/lib/payment/open-created-payment';
import { currentClientSurface } from '@/lib/policy/defaults';
import { useHaptic, useTelegramBackButton } from '@/lib/telegram';
import { cn } from '@/lib/utils';
import { feedbackAfterPaint, startAction } from '@/lib/perf/action-tracker';
import { trackPaymentOrderCreate } from '@/lib/perf/payment-timing';
import { paymentTypeLabel } from '@/lib/utils/payment';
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
  const {
    paymentType,
    setPaymentType,
    paymentTypes,
    visiblePaymentTypes,
    hasMorePaymentTypes,
    showAllPaymentTypes,
    recommendAlipay,
  } = useCheckoutPaymentType(paymentChannels);
  const paymentAvailable = paymentTypes.includes(paymentType);
  const selection = resolveCheckoutSelection({
    selectedKey: monthlyPlan ? selectionKey('vip', monthlyPlan.id) : null,
    creditPlans: [],
    vipPlans: monthlyPlan ? [monthlyPlan] : [],
  });
  const renewal = useActiveRenewal(vipQuery);
  const benefits = vipQuery.data?.benefits;
  const discountLabel = formatDiscountLabel(benefits?.text_discount_rate ?? Number.NaN);
  const membership = vipQuery.data ? vipMembershipSummary(vipQuery.data) : null;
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
      if (error instanceof ApiClientError && error.code === 'PAYMENT_CHANNEL_DISABLED') {
        setCheckoutError(error.message);
      } else {
        setCheckoutError('订单没创建成功，再试一次吧。');
      }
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
    if (currentClientSurface() === 'telegram') {
      impact('light');
      setVpnNoticeOpen(true);
      return;
    }
    void handleSubmit();
  }, [
    selection,
    paymentAvailable,
    plansQuery.isError,
    createOrder.isPending,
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
      </div>

      <VipCheckoutFooter
        checkoutError={checkoutError}
        paymentType={paymentType}
        paymentTypes={paymentTypes}
        visiblePaymentTypes={visiblePaymentTypes}
        hasMorePaymentTypes={hasMorePaymentTypes}
        recommendAlipay={recommendAlipay}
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

      <TelegramVpnNoticeDialog
        open={vpnNoticeOpen}
        paymentType={paymentType}
        priceCents={renewal ? renewal.offer.price_cents : monthlyPlan?.price_cents}
        pending={createOrder.isPending}
        arrivalText="付完返回本页，会员自动生效"
        onDismiss={() => setVpnNoticeOpen(false)}
        onConfirm={() => {
          setVpnNoticeOpen(false);
          void handleSubmit();
        }}
      />
    </main>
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

function VipCheckoutFooter({
  checkoutError,
  paymentType,
  paymentTypes,
  visiblePaymentTypes,
  hasMorePaymentTypes,
  recommendAlipay,
  pending,
  payDisabled,
  payHighlighted,
  buttonLabel,
  onSelectPaymentType,
  onShowAllPaymentTypes,
  onPayClick,
}: {
  checkoutError: string | null;
  paymentType: PaymentType;
  paymentTypes: PaymentType[];
  visiblePaymentTypes: PaymentType[];
  hasMorePaymentTypes: boolean;
  recommendAlipay: boolean;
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
      className="shrink-0 border-t border-border bg-background/95 px-4 py-3 backdrop-blur-md"
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 0.75rem)' }}
    >
      {checkoutError ? (
        <p className="mb-2 flex items-start gap-2 text-[12px] text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {checkoutError}
        </p>
      ) : null}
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
                {isAlipay && recommendAlipay ? <RecommendBadge /> : null}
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
          {paymentTypes.length === 0 ? (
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
