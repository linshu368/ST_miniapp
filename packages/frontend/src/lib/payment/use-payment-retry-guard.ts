'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { PaymentOrder, PaymentProductType, PaymentType } from '@miniapp/shared';

import { useRecentPaymentOrdersQuery } from '@/lib/api/payment';
import { recordPaymentGuidance } from '@/lib/perf/payment-guidance-events';
import { continueStoredPayment } from './open-created-payment';
import { hasPaymentOpenUrl } from './open-storage';
import { findReusablePendingOrder, shouldSuggestSupport } from './retry-policy';

export interface ContinuePaymentPrompt {
  order: PaymentOrder;
  onContinue: () => void;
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
  const orders = recent.data?.items;
  const [pending, setPending] = useState<{ order: PaymentOrder; proceed: () => void } | null>(null);

  const supportHintVisible = useMemo(
    () => enabled && shouldSuggestSupport(orders, Date.now()),
    [enabled, orders]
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
              hasStoredUrl: (id) => hasPaymentOpenUrl(id),
            })
          : null;
      if (!reusable) {
        proceed();
        return;
      }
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

  const prompt: ContinuePaymentPrompt | null = pending
    ? {
        order: pending.order,
        onContinue: () => {
          const { order, proceed } = pending;
          setPending(null);
          recordPaymentGuidance({
            action: 'continue_old_order',
            trigger: 'checkout',
            paymentType,
            productType,
          });
          // 链接在弹窗期间过期（30 分钟 TTL）时退回正常下单。
          if (!continueStoredPayment({ router, orderId: order.id, returnTo })) proceed();
        },
        onCreateNew: () => {
          const { proceed } = pending;
          setPending(null);
          recordPaymentGuidance({
            action: 'create_new_order',
            trigger: 'checkout',
            paymentType,
            productType,
          });
          proceed();
        },
        onDismiss: () => setPending(null),
      }
    : null;

  return { supportHintVisible, guardPay, prompt };
}
