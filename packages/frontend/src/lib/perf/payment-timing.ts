'use client';

import { useEffect, useRef } from 'react';
import * as Sentry from '@sentry/nextjs';
import type { PaymentOrder, PaymentProductType, PaymentType } from '@miniapp/shared';

import { readPaymentOpenMeta } from '@/lib/payment/open-storage';
import { getMetricDimensions } from './env-tags';
import { recordEngineeringEvent, recordEngineeringMeasurement } from './grafana';

const MAX_PAYMENT_DURATION_MS = 1_800_000;

export type FrontendPaymentStage = 'order_create' | 'app_resume_confirm' | 'e2e_to_paid';
export type FrontendPaymentOutcome = 'succeeded' | 'failed' | 'expired';

/**
 * 前端支付链路阶段计时（Grafana Faro + Sentry Metrics 双写）。
 * 维度全部来自受控低基数枚举（surface / os / payment_type / product_type / stage / outcome），严禁传入订单号或用户 ID。
 */
export function recordPaymentStageTiming(input: {
  stage: FrontendPaymentStage;
  paymentType: PaymentType;
  productType?: PaymentProductType;
  outcome: FrontendPaymentOutcome;
  durationMs: number;
}): void {
  if (!Number.isFinite(input.durationMs) || input.durationMs < 0) return;
  const durationMs = Math.min(Math.round(input.durationMs), MAX_PAYMENT_DURATION_MS);
  const dims = getMetricDimensions();
  const productType: PaymentProductType = input.productType ?? 'credits';
  const signalName = input.stage === 'e2e_to_paid' ? 'payment.e2e' : 'payment.stage';
  const attrs = {
    payment_type: input.paymentType,
    product_type: productType,
    stage: input.stage,
    outcome: input.outcome,
    surface: dims.surface,
    os: dims.os,
  };

  recordEngineeringMeasurement(signalName, durationMs, attrs);
  recordEngineeringEvent(signalName, attrs);

  try {
    Sentry.metrics.count('payment.stage.total', 1, { attributes: attrs });
    Sentry.metrics.distribution('payment.stage.duration', durationMs, {
      unit: 'millisecond',
      attributes: attrs,
    });
  } catch {
    // 观测异常绝不阻断支付页渲染或跳转。
  }
}

/** 包装下单请求并记录节点 ① order_create 耗时（覆盖成功与失败）。 */
export async function trackPaymentOrderCreate<T>(
  meta: { paymentType: PaymentType; productType: PaymentProductType },
  run: () => Promise<T>
): Promise<{ result: T; clickedAt: number }> {
  const clickedAt = Date.now();
  try {
    const result = await run();
    recordPaymentStageTiming({
      stage: 'order_create',
      paymentType: meta.paymentType,
      productType: meta.productType,
      outcome: 'succeeded',
      durationMs: Date.now() - clickedAt,
    });
    return { result, clickedAt };
  } catch (error) {
    recordPaymentStageTiming({
      stage: 'order_create',
      paymentType: meta.paymentType,
      productType: meta.productType,
      outcome: 'failed',
      durationMs: Date.now() - clickedAt,
    });
    throw error;
  }
}

/**
 * 在订单等待/回跳确认页记录：
 * - 节点 ④ app_resume_confirm（用户回到 App/Web 订单页 → 看到终态确认的耗时）
 * - 节点 ⑤ e2e_to_paid（从点击立即支付/建单 → 订单页确认到账的端到端耗时）
 */
export function usePaymentReturnTiming(input: {
  orderId: string | undefined;
  order: PaymentOrder | undefined;
  paymentReturned: boolean;
}): void {
  const { orderId, order, paymentReturned } = input;
  const resumedAtRef = useRef<number | null>(null);
  const reportedResumeRef = useRef(false);
  const reportedE2eRef = useRef(false);

  useEffect(() => {
    resumedAtRef.current = paymentReturned ? Date.now() : null;
    reportedResumeRef.current = false;
    reportedE2eRef.current = false;
  }, [orderId, paymentReturned]);

  useEffect(() => {
    if (!orderId || typeof document === 'undefined') return;
    let wasHidden = false;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        wasHidden = true;
        return;
      }
      if (wasHidden && resumedAtRef.current === null) {
        resumedAtRef.current = Date.now();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [orderId]);

  useEffect(() => {
    if (!orderId || !order) return;
    if (order.status !== 'completed' && order.status !== 'expired' && order.status !== 'failed') {
      return;
    }
    const productType: PaymentProductType = order.product_type ?? 'credits';
    const outcome: FrontendPaymentOutcome =
      order.status === 'completed'
        ? 'succeeded'
        : order.status === 'expired'
          ? 'expired'
          : 'failed';
    const now = Date.now();

    if (!reportedResumeRef.current && resumedAtRef.current !== null) {
      reportedResumeRef.current = true;
      recordPaymentStageTiming({
        stage: 'app_resume_confirm',
        paymentType: order.payment_type,
        productType,
        outcome,
        durationMs: Math.max(0, now - resumedAtRef.current),
      });
    }

    if (!reportedE2eRef.current && order.status === 'completed') {
      const meta = readPaymentOpenMeta(orderId, now);
      const startMs = meta?.clickedAt ?? meta?.orderCreatedAt ?? Date.parse(order.created_at);
      if (Number.isFinite(startMs) && now - startMs <= MAX_PAYMENT_DURATION_MS) {
        reportedE2eRef.current = true;
        recordPaymentStageTiming({
          stage: 'e2e_to_paid',
          paymentType: order.payment_type,
          productType,
          outcome: 'succeeded',
          durationMs: Math.max(0, now - startMs),
        });
      }
    }
  }, [order, orderId]);
}
