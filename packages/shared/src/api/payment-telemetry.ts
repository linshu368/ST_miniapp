import { z } from 'zod';

/**
 * 支付全链路分段与端到端观测契约（前后端 & 桥接页共享单一真相源）。
 * 所有枚举值均为有界低基数标签，可直接进入 Grafana Prometheus / Loki / Faro 与 Sentry Metrics。
 */
export const PAYMENT_TELEMETRY_STAGES = [
  'order_create',
  'bridge_unwrap',
  'create_to_bridge',
  'bridge_to_cashier',
  'bridge_resume',
  'return_page',
  'app_resume_confirm',
  'e2e_to_cashier',
  'e2e_to_return',
  'e2e_to_paid',
] as const;
export type PaymentTelemetryStage = (typeof PAYMENT_TELEMETRY_STAGES)[number];
export const PaymentTelemetryStageSchema = z.enum(PAYMENT_TELEMETRY_STAGES);

export const PAYMENT_BRIDGE_CLIENT_STAGES = ['bridge_to_cashier', 'bridge_resume'] as const;
export type PaymentBridgeClientStage = (typeof PAYMENT_BRIDGE_CLIENT_STAGES)[number];
export const PaymentBridgeClientStageSchema = z.enum(PAYMENT_BRIDGE_CLIENT_STAGES);

export const PAYMENT_LAUNCH_MODES = [
  'wap',
  'deeplink',
  'form_submit',
  'wechat_deeplink',
  'desktop_qr',
  'unknown',
] as const;
export type PaymentLaunchMode = (typeof PAYMENT_LAUNCH_MODES)[number];
export const PaymentLaunchModeSchema = z.enum(PAYMENT_LAUNCH_MODES);

export const PAYMENT_TELEMETRY_OUTCOMES = [
  'succeeded',
  'failed',
  'timeout',
  'degraded',
  'stalled',
  'blocked',
  'manual_tap',
  'expired',
] as const;
export type PaymentTelemetryOutcome = (typeof PAYMENT_TELEMETRY_OUTCOMES)[number];
export const PaymentTelemetryOutcomeSchema = z.enum(PAYMENT_TELEMETRY_OUTCOMES);

export const PAYMENT_BRIDGE_CLIENT_OUTCOMES = [
  'succeeded',
  'stalled',
  'blocked',
  'manual_tap',
  'failed',
] as const;
export type PaymentBridgeClientOutcome = (typeof PAYMENT_BRIDGE_CLIENT_OUTCOMES)[number];
export const PaymentBridgeClientOutcomeSchema = z.enum(PAYMENT_BRIDGE_CLIENT_OUTCOMES);

/** POST /api/payment/telemetry 请求体（由零依赖桥接页通过 sendBeacon/fetch 上报，凭加密票据鉴权）。 */
export const PaymentClientTelemetryRequestSchema = z
  .object({
    t: z.string().regex(/^[A-Za-z0-9_-]{24,1024}$/),
    stage: PaymentBridgeClientStageSchema,
    duration_ms: z.number().finite().min(0).max(1_800_000),
    outcome: PaymentBridgeClientOutcomeSchema,
    launch_mode: PaymentLaunchModeSchema.optional(),
  })
  .strict();

export type PaymentClientTelemetryRequest = z.infer<typeof PaymentClientTelemetryRequestSchema>;
