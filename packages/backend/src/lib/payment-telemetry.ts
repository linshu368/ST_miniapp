import { createHash } from 'node:crypto';
import * as Sentry from '@sentry/node';
import type {
  PaymentBrowserFamily,
  PaymentClientTiming,
  PaymentLaunchMode,
  PaymentProductType,
  PaymentTelemetryOutcome,
  PaymentTelemetryStage,
  PaymentType,
} from '@miniapp/shared';
import {
  countEngineering,
  durationEngineering,
  eventEngineering,
} from './engineering-observability.js';
import { boundedLabel } from './engineering-telemetry-exporter.js';
import { sendBackendSentryLog } from '../platform/observability/sentry.js';

export type PaymentTelemetrySurface = 'telegram' | 'web' | 'android' | 'unknown';
export type PaymentTelemetryOs = 'ios' | 'android' | 'desktop' | 'unknown';

const MAX_STAGE_DURATION_MS = 1_800_000;
const ORDER_META_TTL_MS = 60 * 60 * 1_000;
const MAX_ORDER_META_ENTRIES = 10_000;

export interface PaymentOrderTelemetryMeta {
  paymentType: PaymentType;
  surface: PaymentTelemetrySurface;
  os: PaymentTelemetryOs;
  productType: PaymentProductType;
  createdAt: number;
  recordedAt: number;
}

const recentOrderMeta = new Map<string, PaymentOrderTelemetryMeta>();

/** 从 User-Agent 归类有界 OS 维度，不保留原始 UA。 */
export function classifyPaymentOs(userAgent: string | undefined): PaymentTelemetryOs {
  if (!userAgent) return 'unknown';
  if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios';
  if (/Android/i.test(userAgent)) return 'android';
  if (/Windows NT|Macintosh|Linux x86_64|CrOS/i.test(userAgent)) return 'desktop';
  return 'unknown';
}

/**
 * 从 User-Agent 归类有界低基数浏览器家族（不保留原始 UA），仅进 Loki 事件属性，严禁进 Prometheus 标签。
 * 匹配顺序先国产浏览器与 App 内置壳，再兜底 Chrome / Safari，避免国产浏览器 UA 里的 Chrome/Safari 字样抢匹配。
 */
export function classifyPaymentBrowserFamily(userAgent: string | undefined): PaymentBrowserFamily {
  if (!userAgent) return 'unknown';
  if (/MicroMessenger/i.test(userAgent)) return 'wechat';
  if (/AlipayClient|AliApp\(AP/i.test(userAgent)) return 'alipay';
  if (/MiuiBrowser|XiaoMi/i.test(userAgent)) return 'miui';
  if (/HuaweiBrowser|HarmonyOS.*Browser/i.test(userAgent)) return 'huawei';
  if (/HeyTapBrowser|OPPOBrowser/i.test(userAgent)) return 'oppo';
  if (/VivoBrowser/i.test(userAgent)) return 'vivo';
  if (/Quark/i.test(userAgent)) return 'quark';
  if (/UCBrowser/i.test(userAgent)) return 'uc';
  if (/MQQBrowser|QQBrowser/i.test(userAgent)) return 'qq';
  if (/EdgA\/|EdgiOS\/|Edg\//i.test(userAgent)) return 'edge';
  if (/Android/i.test(userAgent) && /;\s*wv\b/i.test(userAgent)) return 'android_webview';
  if (/Chrome\/|CriOS\//i.test(userAgent)) return 'chrome';
  if (/Safari\//i.test(userAgent)) return 'safari';
  return 'other';
}

/** 仅用于 Loki/Sentry 单笔排障关联的脱敏订单指纹（12 位 hex），严禁进入 Prometheus 标签。 */
export function hashPaymentOrderKey(orderId: string | null | undefined): string | undefined {
  if (!orderId) return undefined;
  return createHash('sha256').update(orderId, 'utf8').digest('hex').slice(0, 12);
}

/** 在本实例内存短暂记住下单时的端/系统/渠道，供 Webhook 结算或 Web 302 极速回跳补齐维度。 */
export function rememberPaymentOrderMeta(
  orderId: string,
  meta: Omit<PaymentOrderTelemetryMeta, 'recordedAt'>
): void {
  const now = Date.now();
  if (recentOrderMeta.size >= MAX_ORDER_META_ENTRIES) {
    for (const [key, value] of recentOrderMeta) {
      if (now - value.recordedAt > ORDER_META_TTL_MS) recentOrderMeta.delete(key);
    }
    if (recentOrderMeta.size >= MAX_ORDER_META_ENTRIES) {
      const oldest = recentOrderMeta.keys().next().value;
      if (oldest) recentOrderMeta.delete(oldest);
    }
  }
  recentOrderMeta.set(orderId, { ...meta, recordedAt: now });
}

export function lookupPaymentOrderMeta(
  orderId: string | null | undefined
): PaymentOrderTelemetryMeta | null {
  if (!orderId) return null;
  const found = recentOrderMeta.get(orderId);
  if (!found) return null;
  if (Date.now() - found.recordedAt > ORDER_META_TTL_MS) {
    recentOrderMeta.delete(orderId);
    return null;
  }
  return found;
}

export interface ObservePaymentStageInput {
  stage: PaymentTelemetryStage;
  paymentType: PaymentType;
  surface: PaymentTelemetrySurface;
  os?: PaymentTelemetryOs;
  productType?: PaymentProductType;
  outcome: PaymentTelemetryOutcome;
  durationMs?: number;
  orderId?: string | null;
  /** 续付新单关联的原订单号；仅脱敏为 retry_of_order_key 进 Loki，严禁进入 Prometheus 标签。 */
  retryOfOrderId?: string | null;
  launchMode?: PaymentLaunchMode;
  cacheHit?: boolean;
  /** 浏览器端上报来源页；只进 Loki 事件属性，不进指标标签。 */
  page?: 'bridge' | 'return';
  /** 有界低基数浏览器家族；只进 Loki 事件属性，不进 Prometheus 指标标签。 */
  browserFamily?: PaymentBrowserFamily;
  /** 浏览器端页面加载分段；数值高基数，只进 Loki 事件属性。 */
  timing?: PaymentClientTiming;
}

/**
 * 支付链路阶段计时与漏斗计数唯一后端出口：
 * 同时写入 Grafana OTLP（Prometheus 指标 + Loki payment.stage 事件）与 Sentry Metrics。
 */
export function observePaymentStage(input: ObservePaymentStageInput): void {
  const metricAttrs: Record<string, string> = {
    payment_type: input.paymentType,
    surface: normalizeSurface(input.surface),
    os: input.os ?? 'unknown',
    product_type: input.productType ?? 'credits',
    stage: input.stage,
    outcome: input.outcome,
  };
  const durationMs = sanitizeDurationMs(input.durationMs);

  countEngineering('st_payment_stage', metricAttrs);
  if (durationMs !== undefined) {
    durationEngineering('st_payment_stage_duration', durationMs, metricAttrs);
  }

  const orderKey = hashPaymentOrderKey(input.orderId);
  const retryOfOrderKey = hashPaymentOrderKey(input.retryOfOrderId);
  const eventAttrs: Record<string, string | number | boolean> = {
    ...metricAttrs,
    ...(durationMs !== undefined ? { duration_ms: Math.round(durationMs) } : {}),
    ...(input.launchMode ? { launch_mode: input.launchMode } : {}),
    ...(input.cacheHit !== undefined ? { cache_hit: input.cacheHit } : {}),
    ...(orderKey ? { order_key: orderKey } : {}),
    ...(retryOfOrderKey ? { retry_of_order_key: retryOfOrderKey } : {}),
    ...(input.page ? { page: input.page } : {}),
    ...(input.browserFamily ? { browser_family: input.browserFamily } : {}),
    ...timingAttrs(input.timing),
  };
  eventEngineering('payment.stage', eventAttrs);

  try {
    Sentry.metrics.count('payment.stage.total', 1, { attributes: metricAttrs });
    if (durationMs !== undefined) {
      Sentry.metrics.distribution('payment.stage.duration', durationMs, {
        unit: 'millisecond',
        attributes: metricAttrs,
      });
    }
  } catch {
    // 观测故障绝不阻断支付主流程。
  }
}

export interface ObservePaymentDegradeInput {
  paymentType: PaymentType;
  surface: PaymentTelemetrySurface;
  os?: PaymentTelemetryOs;
  productType?: PaymentProductType;
  reason: string;
  orderId?: string | null;
  durationMs?: number;
  /** 有界低基数浏览器家族；只进 Loki / Sentry 详情，不进 Prometheus 指标标签。 */
  browserFamily?: PaymentBrowserFamily;
}

/** 桥接解包/回跳/收银台拉起降级事件（Prometheus + Loki + Sentry Metrics & Logs）。 */
export function observePaymentDegrade(input: ObservePaymentDegradeInput): void {
  const attrs: Record<string, string> = {
    payment_type: input.paymentType,
    surface: normalizeSurface(input.surface),
    os: input.os ?? 'unknown',
    product_type: input.productType ?? 'credits',
    reason: boundedLabel('payment_degrade_reason', input.reason, 32),
  };
  const durationMs = sanitizeDurationMs(input.durationMs);
  const orderKey = hashPaymentOrderKey(input.orderId);

  countEngineering('st_payment_bridge_degrades', attrs);
  const detail: Record<string, string | number | boolean> = {
    ...attrs,
    ...(durationMs !== undefined ? { duration_ms: Math.round(durationMs) } : {}),
    ...(orderKey ? { order_key: orderKey } : {}),
    ...(input.browserFamily ? { browser_family: input.browserFamily } : {}),
  };
  eventEngineering('payment.bridge.degrade', detail);

  try {
    Sentry.metrics.count('payment.bridge.degrade', 1, { attributes: attrs });
    sendBackendSentryLog('warn', 'payment.bridge.degrade', detail);
  } catch {
    // 观测故障绝不阻断支付主流程。
  }
}

function normalizeSurface(surface: string | undefined): PaymentTelemetrySurface {
  if (surface === 'telegram' || surface === 'web' || surface === 'android') return surface;
  return 'unknown';
}

function timingAttrs(timing: PaymentClientTiming | undefined): Record<string, number> {
  const attrs: Record<string, number> = {};
  if (!timing) return attrs;
  for (const [key, value] of Object.entries(timing)) {
    const ms = sanitizeDurationMs(value);
    if (ms !== undefined) attrs[key] = Math.round(ms);
  }
  return attrs;
}

function sanitizeDurationMs(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) return undefined;
  return Math.min(value, MAX_STAGE_DURATION_MS);
}

/** 回跳页统一埋点（return_page + e2e_to_return + 可选对账超时降级），避免在各回跳路由重复模板代码。 */
export function observePaymentReturn(input: {
  surface: PaymentTelemetrySurface;
  userAgent: string;
  orderId: string | null;
  order: { payment_type: PaymentType; product_type: PaymentProductType; created_at: string } | null;
  timedOut: boolean;
  durationMs: number;
}): void {
  const meta = lookupPaymentOrderMeta(input.orderId);
  const paymentType = input.order?.payment_type ?? meta?.paymentType ?? 'alipay';
  const productType = input.order?.product_type ?? meta?.productType ?? 'credits';
  const os = classifyPaymentOs(input.userAgent);
  const browserFamily = classifyPaymentBrowserFamily(input.userAgent);
  const outcome: PaymentTelemetryOutcome = input.timedOut
    ? 'timeout'
    : input.orderId
      ? 'succeeded'
      : 'failed';

  observePaymentStage({
    stage: 'return_page',
    paymentType,
    surface: input.surface,
    os,
    productType,
    outcome,
    durationMs: input.durationMs,
    orderId: input.orderId,
    browserFamily,
  });

  if (input.timedOut) {
    observePaymentDegrade({
      paymentType,
      surface: input.surface,
      os,
      productType,
      reason: 'return_reconcile_timeout',
      orderId: input.orderId,
      durationMs: input.durationMs,
      browserFamily,
    });
  }

  const createdMs = input.order?.created_at ? Date.parse(input.order.created_at) : meta?.createdAt;
  if (input.orderId && createdMs !== undefined && Number.isFinite(createdMs)) {
    observePaymentStage({
      stage: 'e2e_to_return',
      paymentType,
      surface: input.surface,
      os,
      productType,
      outcome: 'succeeded',
      durationMs: Math.max(0, Date.now() - createdMs),
      orderId: input.orderId,
      browserFamily,
    });
  }
}
