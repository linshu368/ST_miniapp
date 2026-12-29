'use client';

import { usePageReady } from '@/lib/perf/page-ready';
import { usePaymentReturnTiming } from '@/lib/perf/payment-timing';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Loader2, XCircle } from 'lucide-react';
import { RECHARGE_PAGE_DISPLAY, type PaymentOrder, type PaymentType } from '@miniapp/shared';

import { Button } from '@/components/ui/button';
import { CompletedView, PendingView, TerminalView } from '@/components/payment/order-status-views';
import {
  PaymentReturnGuidance,
  switchChannelPath,
} from '@/components/payment/payment-return-guidance';
import {
  paymentKeys,
  usePaymentOrderQuery,
  usePaymentPlansQuery,
  useRetryPaymentOrderMutation,
} from '@/lib/api/payment';
import { otherPaymentType } from '@/lib/payment/retry-policy';
import { paymentTypeLabel, resolveCheckoutCreateError } from '@/lib/utils/payment';
import {
  adoptPayUrlQueryIntoStorage,
  clearPaymentOpenIfTerminal,
  paymentOpenStartedAt,
  paymentOrderPagePath,
  readPaymentOpenMeta,
} from '@/lib/payment/open-storage';
import {
  usePaymentReturnSignal,
  type PaymentReturnTrigger,
} from '@/lib/payment/use-payment-return-signal';
import { recordPaymentGuidance } from '@/lib/perf/payment-guidance-events';
import { feedbackAfterPaint, startAction } from '@/lib/perf/action-tracker';
import { openCreatedPayment } from '@/lib/payment/open-created-payment';
import { closeCapacitorPaymentBrowser } from '@/lib/payment/capacitor-host';
import { isAndroidNativeHost } from '@/lib/policy/runtime-surface';
import { remainingSeconds, safePaymentReturnTo } from '@/lib/utils/payment';
import { useHaptic, useTelegramBackButton } from '@/lib/telegram';
import { vipKeys } from '@/lib/api/vip';
import { modelCatalogKeys, reselectFreeZoneAfterVip } from '@/lib/api/models';

export default function PaymentPendingPage() {
  const params = useParams<{ orderId: string }>();
  const orderId = params?.orderId ? decodeURIComponent(params.orderId) : undefined;
  const search = useSearchParams();
  const paymentStarted = search?.get('payment_started') === '1';
  const returnToFromQuery = safePaymentReturnTo(search?.get('returnTo') ?? null);
  const { data, isLoading, isError } = usePaymentOrderQuery(orderId);
  const channels = usePaymentPlansQuery().data?.payment_channels;
  const order = data?.order;
  const { storedReturnTo, paymentStartedAt } = useStoredPaymentOpen({
    orderId,
    order,
    payUrlFromQuery: search?.get('pay_url') ?? null,
    returnToFromQuery,
  });
  const returnTo = returnToFromQuery ?? storedReturnTo;

  const router = useRouter();
  const rechargePath = returnTo
    ? `/profile/recharge?returnTo=${encodeURIComponent(returnTo)}`
    : '/profile/recharge';
  const queryClient = useQueryClient();
  usePageReady(
    '/profile/recharge/:id',
    Boolean(orderId) && data?.order !== undefined && !isError,
    false,
    isError
  );
  const pendingArrivalHint = RECHARGE_PAGE_DISPLAY.pendingArrivalHint;

  // 返回不能用 push：那会把星尘商店压成新的历史条目，商店自己的返回键再 back
  // 回到本页，取消支付时就在两页之间死循环。
  // payment_started=1 只由充值页下单跳转时带上，所以它同时也是「上一格就是商店」的判据；
  // 支付回跳深链走的是 router.replace，栈里没有商店那一格，只能用 replace 顶掉本页。
  const goBack = useCallback(() => {
    if (paymentStarted) {
      router.back();
      return;
    }
    router.replace(rechargePath);
  }, [paymentStarted, rechargePath, router]);
  useTelegramBackButton(goBack);

  usePaymentReturnTiming({
    orderId,
    order,
    paymentReturned: search?.get('payment') === 'returned',
  });
  usePaymentCompletedEffects({ order, queryClient });
  useSupersededRedirect({ order, paymentStarted, returnTo, router });
  const remaining = usePendingOrderCountdown(order);
  const returnTrigger = usePaymentReturnSignal({
    active: order?.status === 'pending',
    startedAt: paymentStartedAt,
    paymentReturnedParam: search?.get('payment') === 'returned',
  });
  const retry = useOrderPageRetry({ order, returnTrigger, returnTo, router });

  if (isLoading || !orderId || (order?.status === 'superseded' && order.superseded_by_order_id)) {
    return (
      <Screen>
        <LoadingView />
      </Screen>
    );
  }
  if (isError || !order) {
    return (
      <Screen>
        <ErrorView onBack={goBack} message="订单不存在或加载失败" />
      </Screen>
    );
  }

  return (
    <Screen>
      <OrderHeader onBack={goBack} />
      <div className="flex flex-1 flex-col px-5 pb-10 pt-4">
        {order.status === 'pending' ? (
          <PendingView
            order={order}
            remaining={remaining}
            canReopenPayment={remaining > 0}
            retrying={retry.isPending}
            retryError={retry.error}
            onReopenPayment={() => retry.run()}
            onBack={goBack}
            arrivalHint={pendingArrivalHint}
            guidance={
              returnTrigger ? (
                <PaymentReturnGuidance
                  order={order}
                  trigger={returnTrigger}
                  returnTo={returnTo}
                  onSwitchChannel={(target) => retry.run(target)}
                  switching={retry.isPending}
                />
              ) : null
            }
          />
        ) : order.status === 'completed' ? (
          <CompletedView
            order={order}
            // 支付已完成，本页不该再留在栈里等用户按返回退回来。
            onHome={() => router.replace(returnTo ?? '/characters')}
            onOrders={() => router.push('/profile/orders')}
          />
        ) : (
          // 重新下单就是回到星尘商店，走 goBack 的分流逻辑；若另一支付渠道可用，提供快捷换渠道直达。
          <TerminalView
            order={order}
            onRetry={goBack}
            {...buildTerminalSwitchProps(order, channels, returnTo, router)}
            onBack={goBack}
          />
        )}
      </div>
    </Screen>
  );
}

function buildTerminalSwitchProps(
  order: PaymentOrder,
  channels: { alipay_enabled: boolean; wxpay_enabled: boolean } | undefined,
  returnTo: string | null,
  router: ReturnType<typeof useRouter>
) {
  const other = otherPaymentType(order.payment_type);
  const enabled = channels
    ? other === 'alipay'
      ? channels.alipay_enabled
      : channels.wxpay_enabled
    : false;
  if (!enabled) return {};
  return {
    switchChannelLabel: `改用${paymentTypeLabel(other)}支付`,
    onSwitchChannel: () => {
      recordPaymentGuidance({
        action: 'switch_channel',
        trigger: 'terminal',
        paymentType: other,
        productType: order.product_type ?? 'credits',
      });
      router.replace(switchChannelPath(order, other, returnTo));
    },
  };
}

/** 访问已被续付替代的旧单链接时自动跳到接替新单，避免停留在失效页。 */
function useSupersededRedirect(input: {
  order: PaymentOrder | undefined;
  paymentStarted: boolean;
  returnTo: string | null;
  router: ReturnType<typeof useRouter>;
}) {
  const { order, paymentStarted, returnTo, router } = input;
  useEffect(() => {
    if (order?.status === 'superseded' && order.superseded_by_order_id) {
      router.replace(
        paymentOrderPagePath(order.superseded_by_order_id, {
          paymentStarted,
          returnTo,
        })
      );
    }
  }, [order, paymentStarted, returnTo, router]);
}

/** 订单等待页续付/换渠道：调用 /retry 刷新上游单号并替代旧单，彻底避免支付宝/微信报「订单已存在」。 */
function useOrderPageRetry(input: {
  order: PaymentOrder | undefined;
  returnTrigger: PaymentReturnTrigger | null;
  returnTo: string | null;
  router: ReturnType<typeof useRouter>;
}) {
  const { order, returnTrigger, returnTo, router } = input;
  const mutation = useRetryPaymentOrderMutation();
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    (targetPaymentType?: PaymentType) => {
      if (!order || mutation.isPending) return;
      setError(null);
      if (!targetPaymentType && returnTrigger) {
        recordPaymentGuidance({
          action: 'reopen_payment',
          trigger: returnTrigger,
          paymentType: order.payment_type,
          productType: order.product_type ?? 'credits',
        });
      }
      const action = startAction(targetPaymentType ? 'order_switch_channel' : 'order_reopen_pay', {
        route: '/profile/recharge/:id',
      });
      void mutation
        .mutateAsync({ orderId: order.id, paymentType: targetPaymentType })
        .then((res) => {
          feedbackAfterPaint(action);
          if (res.already_paid || !res.pay_url) {
            if (res.order.id !== order.id) {
              router.replace(paymentOrderPagePath(res.order.id, { returnTo }));
            }
            return;
          }
          openCreatedPayment({
            router: { push: (href) => router.replace(href) },
            result: { order: res.order, pay_url: res.pay_url },
            returnTo,
          });
        })
        .catch((err) => {
          action.fail();
          const code = (err as { code?: string } | null)?.code;
          if (code === 'PAYMENT_ORDER_NOT_RETRYABLE') {
            setError('该订单已过期，请返回商品页重新下单。');
            return;
          }
          setError(resolveCheckoutCreateError(err as { code?: string; message?: string }).message);
        });
    },
    [mutation, order, returnTo, returnTrigger, router]
  );

  return { run, isPending: mutation.isPending, error };
}

/** 本机保存的收银台记录：回流地址、最近一次去付款的时间；订单终态后清掉。 */
function useStoredPaymentOpen(input: {
  orderId: string | undefined;
  order: PaymentOrder | undefined;
  payUrlFromQuery: string | null;
  returnToFromQuery: string | null;
}) {
  const { orderId, order, payUrlFromQuery, returnToFromQuery } = input;
  const [storedReturnTo, setStoredReturnTo] = useState<string | null>(null);
  const [paymentStartedAt, setPaymentStartedAt] = useState<number | null>(null);

  useEffect(() => {
    if (!orderId) return;
    adoptPayUrlQueryIntoStorage(orderId, payUrlFromQuery, returnToFromQuery);
    const meta = readPaymentOpenMeta(orderId);
    setStoredReturnTo(meta?.returnTo ?? null);
    setPaymentStartedAt(paymentOpenStartedAt(meta));
  }, [orderId, payUrlFromQuery, returnToFromQuery]);

  useEffect(() => {
    if (!order || !orderId) return;
    clearPaymentOpenIfTerminal(orderId, order.status);
  }, [order, orderId]);

  return { storedReturnTo, paymentStartedAt };
}

function usePendingOrderCountdown(order: PaymentOrder | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!order || order.status !== 'pending') return;
    const t = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(t);
  }, [order]);

  return useMemo(() => {
    if (!order || order.status !== 'pending') return 0;
    return remainingSeconds(order.expires_at, now);
  }, [order, now]);
}

function usePaymentCompletedEffects(input: {
  order: PaymentOrder | undefined;
  queryClient: ReturnType<typeof useQueryClient>;
}) {
  const { order, queryClient } = input;
  const { notification } = useHaptic();
  const [congratsFired, setCongratsFired] = useState(false);

  useEffect(() => {
    if (order?.status === 'completed' && !congratsFired) {
      notification('success');
      setCongratsFired(true);
    }
  }, [order?.status, congratsFired, notification]);

  useEffect(() => {
    if (order?.status !== 'completed') return;
    void queryClient.invalidateQueries({ queryKey: paymentKeys.wallet() });
    if (order.product_type === 'vip') {
      // 开通会改变签到加成，回到“我的”时不能继续显示开通前的缓存额度。
      void queryClient.invalidateQueries({ queryKey: paymentKeys.checkin() });
      void queryClient.invalidateQueries({ queryKey: vipKeys.status });
      // 刚付完（10 分钟内）才自动选回畅聊：以后从订单列表再点进来，不能把用户自己换的模型改掉。
      const paidAt = order.paid_at ? Date.parse(order.paid_at) : Number.NaN;
      const justPaid = Number.isFinite(paidAt) && Date.now() - paidAt < 10 * 60 * 1000;
      void (justPaid ? reselectFreeZoneAfterVip() : Promise.resolve(null))
        .catch(() => null)
        .finally(() => void queryClient.invalidateQueries({ queryKey: modelCatalogKeys.detail }));
    }
  }, [order?.product_type, order?.status, order?.paid_at, queryClient]);

  useEffect(() => {
    if (order?.status !== 'completed' || !isAndroidNativeHost()) return;
    // 订单确认到账后主动收起可能仍停留在前台的 Chrome Custom Tabs，与 Web 端一样留在订单成功页展示到账结果。
    void closeCapacitorPaymentBrowser();
  }, [order?.status]);
}

function OrderHeader({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex items-center px-5 pt-4">
      <Button
        variant="ghost"
        size="icon"
        onClick={onBack}
        className="-ml-2 rounded-full text-muted-foreground hover:text-foreground"
        aria-label="返回"
      >
        <ChevronLeft className="h-5 w-5" aria-hidden />
      </Button>
    </div>
  );
}

function Screen({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col bg-background pt-[env(safe-area-inset-top)] text-foreground">
      <div className="h-1.5 w-full bg-gradient-to-r from-primary via-rose to-rose-fill" />
      {children}
    </main>
  );
}

function LoadingView() {
  return (
    <div className="flex flex-1 items-center justify-center p-10 text-muted-foreground">
      <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden />
      加载中
    </div>
  );
}

function ErrorView({ onBack, message }: { onBack: () => void; message: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-10 text-center">
      <XCircle className="h-12 w-12 text-destructive" aria-hidden />
      <div className="text-sm text-muted-foreground">{message}</div>
      <Button
        variant="outline"
        onClick={onBack}
        className="px-6 border-border text-muted-foreground hover:bg-secondary"
      >
        返回
      </Button>
    </div>
  );
}
