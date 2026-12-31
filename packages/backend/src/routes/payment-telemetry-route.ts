import type { FastifyInstance } from 'fastify';
import {
  fail,
  PaymentClientTelemetryRequestSchema,
  type PaymentBridgeClientStage,
} from '@miniapp/shared';
import type { PaymentCheckoutBridge } from '../infrastructure/payment/payment-checkout-bridge.js';
import {
  decodeReturnTelemetryToken,
  isReturnTelemetryToken,
  returnTelemetrySecret,
} from '../infrastructure/payment/payment-return-telemetry-token.js';
import {
  classifyPaymentBrowserFamily,
  classifyPaymentOs,
  observePaymentDegrade,
  observePaymentStage,
} from '../lib/payment-telemetry.js';
import type { BridgeRouteHooks } from './payment-bridge-routes.js';

export function createBridgeTelemetryHooks(): BridgeRouteHooks {
  return {
    onBridgeSettled: ({ orderId, paymentType, returnSurface, productType, summary }) => {
      if (summary.bridged) {
        const degraded = summary.wapRedirectResolved === false;
        observePaymentStage({
          stage: 'bridge_unwrap',
          paymentType,
          surface: returnSurface,
          productType,
          outcome: degraded ? 'degraded' : 'succeeded',
          durationMs: summary.durationMs,
          orderId,
        });
        if (degraded) {
          observePaymentDegrade({
            paymentType,
            surface: returnSurface,
            productType,
            reason: `wap_${summary.wapRedirectReason ?? 'unknown'}`,
            orderId,
            durationMs: summary.alipayRedirectMs ?? summary.durationMs,
          });
        }
        return;
      }
      observePaymentStage({
        stage: 'bridge_unwrap',
        paymentType,
        surface: returnSurface,
        productType,
        outcome: 'failed',
        durationMs: summary.durationMs,
        orderId,
      });
      observePaymentDegrade({
        paymentType,
        surface: returnSurface,
        productType,
        reason: summary.reason,
        orderId,
        durationMs: summary.durationMs,
      });
    },
    onBridgeServed: (info) => {
      const ua =
        typeof info.request.headers['user-agent'] === 'string'
          ? info.request.headers['user-agent']
          : '';
      const os = classifyPaymentOs(ua);
      const browserFamily = classifyPaymentBrowserFamily(ua);
      const surface = info.returnSurface ?? 'unknown';
      const paymentType = info.paymentType ?? 'alipay';
      const productType = info.productType ?? 'credits';
      const createToBridgeMs =
        info.createdAt !== undefined ? Math.max(0, Date.now() - info.createdAt) : info.durationMs;
      observePaymentStage({
        stage: 'create_to_bridge',
        paymentType,
        surface,
        os,
        productType,
        outcome:
          info.status === 'ready'
            ? 'succeeded'
            : info.status === 'fallback'
              ? 'degraded'
              : 'expired',
        durationMs: createToBridgeMs,
        orderId: info.orderId,
        cacheHit: info.cacheHit,
        browserFamily,
      });
      if (info.cacheHit === false) {
        observePaymentDegrade({
          paymentType,
          surface,
          os,
          productType,
          reason: 'cache_miss',
          orderId: info.orderId,
          durationMs: info.durationMs,
          browserFamily,
        });
      }
      if (info.status === 'fallback') {
        observePaymentDegrade({
          paymentType,
          surface,
          os,
          productType,
          reason: info.reason ?? 'bridge_fallback',
          orderId: info.orderId,
          durationMs: info.durationMs,
          browserFamily,
        });
      }
    },
  };
}

const DEDUPE_TTL_MS = 20 * 60 * 1_000;
/**
 * 回跳页票据只能报回跳页阶段；中转页票据不能报 return_load（中转页确认已付后跳回应用时会报 return_launch），
 * 避免一类票据冒充另一页的数据。
 */
const RETURN_PAGE_STAGES: ReadonlySet<PaymentBridgeClientStage> = new Set([
  'return_load',
  'return_launch',
]);
const MAX_DEDUPE_ENTRIES = 20_000;

export function registerPaymentTelemetryRoute(app: FastifyInstance, bridge: PaymentCheckoutBridge) {
  const seen = new Map<string, number>();

  const recordOnce = (key: string): boolean => {
    const now = Date.now();
    const existing = seen.get(key);
    if (existing !== undefined && now - existing < DEDUPE_TTL_MS) return false;
    if (seen.size >= MAX_DEDUPE_ENTRIES) {
      for (const [k, ts] of seen) {
        if (now - ts >= DEDUPE_TTL_MS) seen.delete(k);
      }
      if (seen.size >= MAX_DEDUPE_ENTRIES) {
        const oldest = seen.keys().next().value;
        if (oldest) seen.delete(oldest);
      }
    }
    seen.set(key, now);
    return true;
  };

  /**
   * 桥接页零依赖遥测接收口：仅凭 AES-GCM 加密票据鉴权，接受 sendBeacon(text/plain) 或 JSON。
   * 单单每阶段+结果去重一次，防刷防重复放大漏斗计数。
   */
  app.post('/api/payment/telemetry', { bodyLimit: 2_048 }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    let rawBody: unknown = request.body;
    if (typeof rawBody === 'string') {
      try {
        rawBody = JSON.parse(rawBody);
      } catch {
        return reply.status(400).send(fail('BAD_REQUEST', 'Invalid telemetry payload'));
      }
    }

    const parsed = PaymentClientTelemetryRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return reply.status(400).send(fail('BAD_REQUEST', 'Invalid telemetry payload'));
    }

    const { t, stage, duration_ms, outcome, launch_mode, timing } = parsed.data;
    const isReturnToken = isReturnTelemetryToken(t);
    if (isReturnToken ? !RETURN_PAGE_STAGES.has(stage) : stage === 'return_load') {
      return reply.status(400).send(fail('BAD_REQUEST', 'Stage not allowed for this page'));
    }
    const inspected = isReturnToken
      ? decodeReturnTelemetryToken(t, returnTelemetrySecret())
      : bridge.inspectToken(t);
    if (!inspected || !inspected.paymentType) {
      return reply.status(410).send(fail('BRIDGE_TOKEN_EXPIRED', '支付链接已失效'));
    }

    const dedupeKey = `${inspected.orderId}:${stage}:${outcome}`;
    if (!recordOnce(dedupeKey)) {
      return reply.status(204).send();
    }

    const ua =
      typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : '';
    const os = classifyPaymentOs(ua);
    const browserFamily = classifyPaymentBrowserFamily(ua);
    const surface = inspected.returnSurface ?? 'telegram';
    const productType = inspected.productType ?? 'credits';

    observePaymentStage({
      stage,
      paymentType: inspected.paymentType,
      surface,
      os,
      productType,
      outcome,
      durationMs: duration_ms,
      orderId: inspected.orderId,
      launchMode: launch_mode,
      page: isReturnToken ? 'return' : 'bridge',
      browserFamily,
      timing,
    });

    if (
      stage === 'bridge_to_cashier' &&
      outcome === 'succeeded' &&
      inspected.createdAt !== undefined
    ) {
      observePaymentStage({
        stage: 'e2e_to_cashier',
        paymentType: inspected.paymentType,
        surface,
        os,
        productType,
        outcome: 'succeeded',
        durationMs: Math.max(0, Date.now() - inspected.createdAt),
        orderId: inspected.orderId,
        launchMode: launch_mode,
        browserFamily,
      });
    }

    if (stage === 'bridge_to_cashier' && (outcome === 'stalled' || outcome === 'blocked')) {
      observePaymentDegrade({
        paymentType: inspected.paymentType,
        surface,
        os,
        productType,
        reason: outcome === 'stalled' ? 'bridge_stalled' : 'wechat_blocked',
        orderId: inspected.orderId,
        durationMs: duration_ms,
        browserFamily,
      });
    }

    return reply.status(204).send();
  });
}
