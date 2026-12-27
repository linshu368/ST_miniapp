import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  fail,
  ok,
  type PaymentChannelsConfig,
  type PaymentType,
  type RetryPaymentOrderData,
  type RetryPaymentOrderRequest,
} from '@miniapp/shared';
import { requestLogger } from '../lib/logger.js';
import { requireProductAuth } from '../middleware/product-auth.js';
import { getOrCreateDbUserRecord } from '../lib/user.js';
import { getPaymentPlansConfig } from '../features/payment/domain/rechargeRules.js';
import type { RechargeUseCase } from '../features/payment/usecases/RechargeUseCase.js';
import type { MiniappPaymentOrderRepository } from '../infrastructure/repositories/MiniappPaymentOrderRepository.js';
import type {
  BridgeReturnSurface,
  PaymentCheckoutBridge,
} from '../infrastructure/payment/payment-checkout-bridge.js';
import { maybeBridgePaymentUrl, type BridgeRouteHooks } from './payment-bridge-routes.js';
import {
  classifyPaymentOs,
  observePaymentStage,
  rememberPaymentOrderMeta,
  type PaymentTelemetryOs,
} from '../lib/payment-telemetry.js';

export interface RetryOrderRouteDeps {
  recharge: RechargeUseCase;
  orders: MiniappPaymentOrderRepository;
  bridge: PaymentCheckoutBridge;
  bridgeHooks: BridgeRouteHooks;
  isPaymentType: (value: unknown) => value is PaymentType;
  paymentClientIp: (request: Pick<FastifyRequest, 'headers' | 'ip'>) => string;
  resolveSurfaceCheckout: (
    request: FastifyRequest,
    orders: MiniappPaymentOrderRepository,
    defaultRecharge: RechargeUseCase
  ) => { checkout: RechargeUseCase; bridgeBaseUrl?: string } | { disabledMessage: string };
  resolveBridgeReturnSurface: (request: FastifyRequest) => BridgeReturnSurface;
  sendCreateOrderError: (reply: FastifyReply, error: unknown) => unknown;
  describeUrlHost: (value: string) => string;
}

class PaymentChannelDisabledError extends Error {
  constructor(readonly paymentType: PaymentType) {
    super(
      paymentType === 'wxpay'
        ? '当前暂不支持微信支付，请使用支付宝'
        : '当前支付方式暂不可用，请更换支付方式'
    );
    this.name = 'PaymentChannelDisabledError';
  }
}

function assertPaymentChannelEnabled(
  channels: PaymentChannelsConfig,
  paymentType: PaymentType
): void {
  const enabled = paymentType === 'alipay' ? channels.alipay_enabled : channels.wxpay_enabled;
  if (!enabled) throw new PaymentChannelDisabledError(paymentType);
}

export function registerRetryOrder(app: FastifyInstance, deps: RetryOrderRouteDeps) {
  app.post(
    '/api/payment/orders/:id/retry',
    { preHandler: [requireProductAuth] },
    (request, reply) => handleRetryOrderRequest(request, reply, deps)
  );
}

async function handleRetryOrderRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  deps: RetryOrderRouteDeps
) {
  if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

  const { id } = request.params as { id: string };
  const body = (request.body ?? {}) as Partial<RetryPaymentOrderRequest>;
  if (body.payment_type !== undefined && !deps.isPaymentType(body.payment_type)) {
    return reply.status(400).send(fail('BAD_REQUEST', 'Invalid payment retry request'));
  }

  const log = requestLogger(request.log, 'payment');
  const startedAt = Date.now();
  const returnSurface = deps.resolveBridgeReturnSurface(request);
  const os = classifyPaymentOs(
    typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : undefined
  );

  try {
    const [dbUser, plansConfig] = await Promise.all([
      getOrCreateDbUserRecord(request.user),
      getPaymentPlansConfig(),
    ]);
    const checkoutResult = deps.resolveSurfaceCheckout(request, deps.orders, deps.recharge);
    if ('disabledMessage' in checkoutResult) {
      return reply.status(503).send(fail('PAYMENT_DISABLED', checkoutResult.disabledMessage));
    }

    const result = await checkoutResult.checkout.retryOrder({
      orderId: id,
      userId: dbUser.id,
      paymentType: body.payment_type,
      clientIp: deps.paymentClientIp(request),
      clientSurface: returnSurface,
      log,
      assertChannelEnabled: (paymentType) =>
        assertPaymentChannelEnabled(plansConfig.paymentChannels, paymentType),
    });

    const durationMs = Date.now() - startedAt;
    if (result.already_paid || !result.pay_url) {
      log.biz.info(
        {
          event: 'recharge.order.retry',
          userId: dbUser.id,
          orderId: result.order.id,
          paymentType: result.order.payment_type,
          alreadyPaid: true,
          durationMs,
        },
        '续付前查单确认订单已支付'
      );
      return reply.send(ok<RetryPaymentOrderData>(result));
    }

    return reply.send(
      ok<RetryPaymentOrderData>(
        finalizeRetriedCheckout({
          deps,
          result,
          originalOrderId: id,
          userId: dbUser.id,
          returnSurface,
          os,
          bridgeBaseUrl: checkoutResult.bridgeBaseUrl,
          durationMs,
          log,
        })
      )
    );
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    if (error instanceof PaymentChannelDisabledError) {
      return reply.status(400).send(fail('PAYMENT_CHANNEL_DISABLED', error.message));
    }
    observePaymentStage({
      stage: 'order_create',
      paymentType: body.payment_type ?? 'alipay',
      surface: returnSurface,
      os,
      outcome: 'failed',
      durationMs,
      retryOfOrderId: id,
    });
    log.sys.warn(
      { event: 'recharge.order.retry_failed', err: error, orderId: id, durationMs },
      '续付支付订单失败'
    );
    return deps.sendCreateOrderError(reply, error);
  }
}

function finalizeRetriedCheckout(input: {
  deps: RetryOrderRouteDeps;
  result: RetryPaymentOrderData;
  originalOrderId: string;
  userId: string;
  returnSurface: BridgeReturnSurface;
  os: PaymentTelemetryOs;
  bridgeBaseUrl?: string;
  durationMs: number;
  log: ReturnType<typeof requestLogger>;
}): RetryPaymentOrderData {
  const { deps, result, returnSurface, os, durationMs, log } = input;
  const productType = result.order.product_type ?? 'credits';
  rememberPaymentOrderMeta(result.order.id, {
    paymentType: result.order.payment_type,
    surface: returnSurface,
    os,
    productType,
    createdAt: Date.parse(result.order.created_at) || Date.now(),
  });
  const payUrl = maybeBridgePaymentUrl({
    bridge: deps.bridge,
    orderId: result.order.id,
    paymentType: result.order.payment_type,
    payUrl: result.pay_url ?? '',
    amountCents: result.order.amount_cents,
    returnSurface,
    productType,
    baseUrlOverride: input.bridgeBaseUrl,
    log,
    onSettled: deps.bridgeHooks.onBridgeSettled,
  });
  observePaymentStage({
    stage: 'order_create',
    paymentType: result.order.payment_type,
    surface: returnSurface,
    os,
    productType,
    outcome: 'succeeded',
    durationMs,
    orderId: result.order.id,
    retryOfOrderId: result.superseded_order_id ?? input.originalOrderId,
  });
  log.biz.info(
    {
      event: 'recharge.order.retry',
      userId: input.userId,
      orderId: result.order.id,
      supersededOrderId: result.superseded_order_id ?? input.originalOrderId,
      paymentType: result.order.payment_type,
      alreadyPaid: false,
      payUrlHost: deps.describeUrlHost(payUrl),
      durationMs,
    },
    '用户续付刷新支付订单'
  );
  return { ...result, pay_url: payUrl };
}
