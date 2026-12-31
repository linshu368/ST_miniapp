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
  'bridge_load',
  'return_load',
  'return_launch',
] as const;
export type PaymentTelemetryStage = (typeof PAYMENT_TELEMETRY_STAGES)[number];
export const PaymentTelemetryStageSchema = z.enum(PAYMENT_TELEMETRY_STAGES);

export const PAYMENT_BRIDGE_CLIENT_STAGES = [
  'bridge_to_cashier',
  'bridge_resume',
  'bridge_load',
  'return_load',
  'return_launch',
] as const;
export type PaymentBridgeClientStage = (typeof PAYMENT_BRIDGE_CLIENT_STAGES)[number];
export const PaymentBridgeClientStageSchema = z.enum(PAYMENT_BRIDGE_CLIENT_STAGES);

export const PAYMENT_LAUNCH_MODES = [
  'wap',
  'deeplink',
  'form_submit',
  'wechat_deeplink',
  'wechat_intent',
  'desktop_qr',
  'return_tg',
  'return_android',
  'return_web',
  'wallet_handoff',
  'unknown',
] as const;
export type PaymentLaunchMode = (typeof PAYMENT_LAUNCH_MODES)[number];
export const PaymentLaunchModeSchema = z.enum(PAYMENT_LAUNCH_MODES);

/** 桥接页/回跳页浏览器归类（有界低基数枚举，仅进 Loki 事件属性用于排查国产浏览器拦唤起，不进 Prometheus 标签）。 */
export const PAYMENT_BROWSER_FAMILIES = [
  'chrome',
  'miui',
  'huawei',
  'oppo',
  'vivo',
  'quark',
  'uc',
  'qq',
  'edge',
  'safari',
  'wechat',
  'alipay',
  'android_webview',
  'other',
  'unknown',
] as const;
export type PaymentBrowserFamily = (typeof PAYMENT_BROWSER_FAMILIES)[number];
export const PaymentBrowserFamilySchema = z.enum(PAYMENT_BROWSER_FAMILIES);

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

const TelemetryMsSchema = z.number().finite().min(0).max(1_800_000);

/**
 * 浏览器端页面加载分段（毫秒）。open_gap_ms 为前端调用 openLink 到外部浏览器开始导航的间隔，
 * 由同一设备时钟计算；其余来自 Navigation Timing。全部可选，取不到就不带。
 */
export const PaymentClientTimingSchema = z
  .object({
    open_gap_ms: TelemetryMsSchema.optional(),
    dns_ms: TelemetryMsSchema.optional(),
    connect_ms: TelemetryMsSchema.optional(),
    ttfb_ms: TelemetryMsSchema.optional(),
    ready_ms: TelemetryMsSchema.optional(),
  })
  .strict();
export type PaymentClientTiming = z.infer<typeof PaymentClientTimingSchema>;

/**
 * POST /api/payment/telemetry 请求体（由零依赖中转页/回跳页通过 sendBeacon/fetch 上报）。
 * 中转页凭加密票据鉴权；回跳页凭 r1_ 前缀的签名票据鉴权，且只能上报 return_load / return_launch。
 */
export const PaymentClientTelemetryRequestSchema = z
  .object({
    t: z.string().regex(/^[A-Za-z0-9_-]{24,1024}$/),
    stage: PaymentBridgeClientStageSchema,
    duration_ms: TelemetryMsSchema,
    outcome: PaymentBridgeClientOutcomeSchema,
    launch_mode: PaymentLaunchModeSchema.optional(),
    timing: PaymentClientTimingSchema.optional(),
  })
  .strict();

export type PaymentClientTelemetryRequest = z.infer<typeof PaymentClientTelemetryRequestSchema>;
