'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PaymentOrder, PaymentProductType, PaymentType } from '@miniapp/shared';

import { useRecentPaymentOrdersQuery, useRetryPaymentOrderMutation } from '@/lib/api/payment';
import { recordPaymentGuidance } from '@/lib/perf/payment-guidance-events';
import { resolveCheckoutCreateError } from '@/lib/utils/payment';
import { openCreatedPayment } from './open-created-payment';
import { hasConfirmedTelegramVpnNotice, paymentOrderPagePath } from './open-storage';
import {
  findReusablePendingOrder,
  hasRecentCompletedOrder,
  shouldSuggestSupport,
} from './retry-policy';

export interface ContinuePaymentPrompt {
  order: PaymentOrder;
  retrying: boolean;
  retryError: string | null;
  onContinue: () => void;
  onViewOrder: () => void;
  onCreateNew: () => void;
  onDismiss: () => void;
}

/**
 * 充值页与 VIP 页共用：点击支付前检查是否有可继续支付的旧单，并给出多次失败的客服提示。
 * 近期订单没加载出来或加载失败时一律放行，绝不因为这层判断挡住用户下单。
 */
export function usePaymentRetryGuard(input: {
  enabled: boolean;
  productType: PaymentProductType;
  productId: string | undefined;
  paymentType: PaymentType;
  returnTo: string | null;
}) {
  const { enabled, productType, productId, paymentType, returnTo } = input;
  const router = useRouter();
  const recent = useRecentPaymentOrdersQuery({ enabled });
  const retryOrder = useRetryPaymentOrderMutation();
  const orders = recent.data?.items;
  const [pending, setPending] = useState<{ order: PaymentOrder; proceed: () => void } | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);

  const supportHintVisible = useMemo(
    () => enabled && shouldSuggestSupport(orders, Date.now()),
    [enabled, orders]
  );
  const skipVpnNotice = useMemo(
    () => hasConfirmedTelegramVpnNotice() || hasRecentCompletedOrder(orders),
    [orders]
  );
  const reportedSupportRef = useRef(false);
  useEffect(() => {
    if (!supportHintVisible || reportedSupportRef.current) return;
    reportedSupportRef.current = true;
    recordPaymentGuidance({ action: 'support_hint_shown', trigger: 'checkout', productType });
  }, [productType, supportHintVisible]);

  const guardPay = useCallback(
    (proceed: () => void) => {
      const reusable =
        enabled && productId
          ? findReusablePendingOrder(orders, {
              productType,
              productId,
              paymentType,
              now: Date.now(),
            })
          : null;
      if (!reusable) {
        proceed();
        return;
      }
      setRetryError(null);
      recordPaymentGuidance({
        action: 'continue_prompt_shown',
        trigger: 'checkout',
        paymentType,
        productType,
      });
      setPending({ order: reusable, proceed });
    },
    [enabled, orders, paymentType, productId, productType]
  );

  const handleContinue = useCallback(async () => {
    if (!pending || retryOrder.isPending) return;
    await runGuardContinue({
      pending,
      paymentType,
      productType,
      returnTo,
      router,
      retryOrder: retryOrder.mutateAsync,
      onClose: () => setPending(null),
      onError: setRetryError,
    });
  }, [paymentType, pending, productType, retryOrder, returnTo, router]);

  const prompt: ContinuePaymentPrompt | null = pending
    ? {
        order: pending.order,
        retrying: retryOrder.isPending,
        retryError,
        onContinue: () => {
          void handleContinue();
        },
        onViewOrder: () => {
          const { order } = pending;
          setPending(null);
          setRetryError(null);
          router.push(paymentOrderPagePath(order.id, { returnTo }));
        },
        onCreateNew: () => {
          const { proceed } = pending;
          setPending(null);
          setRetryError(null);
          recordPaymentGuidance({
            action: 'create_new_order',
            trigger: 'checkout',
            paymentType,
            productType,
          });
          proceed();
        },
        onDismiss: () => {
          if (retryOrder.isPending) return;
          setPending(null);
          setRetryError(null);
        },
      }
    : null;

  return { supportHintVisible, skipVpnNotice, guardPay, prompt };
}

async function runGuardContinue(input: {
  pending: { order: PaymentOrder; proceed: () => void };
  paymentType: PaymentType;
  productType: PaymentProductType;
  returnTo: string | null;
  router: ReturnType<typeof useRouter>;
  retryOrder: ReturnType<typeof useRetryPaymentOrderMutation>['mutateAsync'];
  onClose: () => void;
  onError: (msg: string | null) => void;
}): Promise<void> {
  const { order, proceed } = input.pending;
  input.onError(null);
  recordPaymentGuidance({
    action: 'continue_old_order',
    trigger: 'checkout',
    paymentType: input.paymentType,
    productType: input.productType,
  });
  try {
    const res = await input.retryOrder({ orderId: order.id, paymentType: input.paymentType });
    input.onClose();
    if (res.already_paid || !res.pay_url) {
      input.router.push(paymentOrderPagePath(res.order.id, { returnTo: input.returnTo }));
      return;
    }
    openCreatedPayment({
      router: input.router,
      result: { order: res.order, pay_url: res.pay_url },
      returnTo: input.returnTo,
    });
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === 'PAYMENT_ORDER_NOT_RETRYABLE' || code === 'PAYMENT_ORDER_NOT_FOUND') {
      input.onClose();
      proceed();
      return;
    }
    input.onError(resolveCheckoutCreateError(error as { code?: string; message?: string }).message);
  }
}

/** 建单接口超过 delayMs 未返回时显示安抚提示，降低网关偶发慢单导致的等待流失。 */
export function useSlowPendingHint(pending: boolean, delayMs = 3_500): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, pending]);
  return slow;
}
