import { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { CheckoutError } from '../features/payment/usecases/checkout-errors.js';
import {
  UnknownPaymentPlanError,
  VipPurchaseDisabledError,
} from '../features/payment/domain/rechargeRules.js';
import { isIP } from 'node:net';
import { config } from '../platform/config.js';
import { ok, fail } from '@miniapp/shared';
import { requestLogger } from '../lib/logger.js';
import type {
  CreatePaymentOrderRequest,
  GetPaymentOrderData,
  GetPaymentOrdersData,
  GetPaymentOrdersQuery,
  GetPaymentPlansData,
  PaymentOrderStatus,
  PaymentType,
} from '@miniapp/shared';
import { optionalProductAuth, requireProductAuth } from '../middleware/product-auth.js';
import { getOrCreateDbUser, getOrCreateDbUserRecord } from '../lib/user.js';
import {
  buildVipPlans,
  getPaymentPageRuntimeConfig,
  getPaymentPlansConfig,
  PaymentPlansConfigError,
} from '../features/payment/domain/rechargeRules.js';
import {
  FirstRechargeIneligibleError,
  isFirstRechargePlanId,
  resolveFirstRechargeOffer,
} from '../features/payment/domain/first-recharge-experiment.js';
import { resolveInChatCheckoutEnabled } from '../features/payment/domain/in-chat-checkout-experiment.js';
import { readVipStrategy } from '../platform/vip-strategy.js';
import { RechargeUseCase } from '../features/payment/usecases/RechargeUseCase.js';
import { reconcileWithGateway } from '../features/payment/usecases/PaymentSettlement.js';
import {
  MiniappPaymentOrderRepository,
  toPaymentOrder,
} from '../infrastructure/repositories/MiniappPaymentOrderRepository.js';
import { EpayPaymentGateway } from '../infrastructure/payment/EpayPaymentGateway.js';
import {
  PaymentCheckoutBridge,
  type BridgeReturnSurface,
} from '../infrastructure/payment/payment-checkout-bridge.js';
import {
  maybeBridgePaymentUrl,
  registerBridgePage,
  type BridgeRouteHooks,
} from './payment-bridge-routes.js';
import {
  createBridgeTelemetryHooks,
  registerPaymentTelemetryRoute,
} from './payment-telemetry-route.js';
import {
  classifyPaymentOs,
  observePaymentStage,
  rememberPaymentOrderMeta,
} from '../lib/payment-telemetry.js';
import { registerPaymentCallbacks } from './payment-callbacks.js';
import { registerRetryOrder } from './payment-retry-route.js';
import { getAndroidPaymentConfig, getWebPaymentConfig } from '../platform/runtime-config.js';
import { isProductSessionUser } from '../features/product-auth/types.js';
import { resolveRequestClientSurface } from '../platform/observability/http-business.js';

const PAYMENT_STATUSES: PaymentOrderStatus[] = ['pending', 'completed', 'expired', 'failed'];
const PAYMENT_TYPES: PaymentType[] = ['alipay', 'wxpay'];

/** Railway public HTTP ingress supplies X-Real-IP; never infer a fixed XFF hop count. */
export function paymentClientIp(
  request: Pick<FastifyRequest, 'headers' | 'ip'>,
  trustRailwayEdge = config.payment.trustRailwayEdge
): string {
  if (!trustRailwayEdge) return request.ip;
  const value = request.headers['x-real-ip'];
  // Fail closed on a missing/malformed edge header; do not substitute a proxy address.
  return typeof value === 'string' && isIP(value) ? value : '';
}

export default async function paymentRoutes(app: FastifyInstance) {
  const orders = new MiniappPaymentOrderRepository();
  const gateway = new EpayPaymentGateway();
  const bridge = new PaymentCheckoutBridge();
  const recharge = new RechargeUseCase(orders, gateway, orders);
  const bridgeHooks = createBridgeTelemetryHooks();
  registerPlans(app, orders);
  registerCreate(app, recharge, orders, bridge, bridgeHooks);
  registerRetryOrder(app, {
    recharge,
    orders,
    bridge,
    bridgeHooks,
    isPaymentType,
    paymentClientIp,
    resolveSurfaceCheckout,
    resolveBridgeReturnSurface,
    sendCreateOrderError,
    describeUrlHost,
  });
  registerBridgePage(app, bridge, orders, gateway, bridgeHooks);
  registerPaymentTelemetryRoute(app, bridge);
  registerOrderDetail(app, orders, gateway, recharge);
  registerOrderList(app, orders);
  registerPaymentCallbacks(app, { orders, gateway });
}

function registerPlans(app: FastifyInstance, orders: MiniappPaymentOrderRepository) {
  app.get('/api/payment/plans', { preHandler: [optionalProductAuth] }, async (request, reply) => {
    try {
      const [pageRuntime, strategy] = await Promise.all([
        getPaymentPageRuntimeConfig(),
        readVipStrategy(),
      ]);
      const trigger = (request.query as { trigger?: unknown } | undefined)?.trigger;
      const isInChatTrigger = trigger === 'in_chat_insufficient';
      let firstRechargeOffer = null;
      let inChatCheckoutEnabled: boolean | null = isInChatTrigger ? false : null;
      if (request.user) {
        reply.header('Cache-Control', 'private, no-store');
        try {
          const dbUser = await getOrCreateDbUserRecord(request.user);
          if (dbUser.id && dbUser.created_at) {
            const [offer, inChatEnabled] = await Promise.all([
              resolveFirstRechargeOffer({
                userId: dbUser.id,
                createdAt: dbUser.created_at,
                hasCompletedOrder: () => orders.hasCompletedOrderForUser(dbUser.id),
              }),
              isInChatTrigger
                ? resolveInChatCheckoutEnabled({
                    userId: dbUser.id,
                    createdAt: dbUser.created_at,
                  })
                : Promise.resolve(null),
            ]);
            firstRechargeOffer = offer;
            inChatCheckoutEnabled = inChatEnabled;
          }
        } catch {
          firstRechargeOffer = null;
        }
      }
      return reply.send(
        ok<GetPaymentPlansData>({
          plans: pageRuntime.plans,
          payment_channels: pageRuntime.paymentChannels,
          vip_plans: buildVipPlans(strategy.purchaseEnabled, strategy.plans),
          first_recharge_offer: firstRechargeOffer,
          ...(inChatCheckoutEnabled !== null
            ? { in_chat_checkout: { enabled: inChatCheckoutEnabled } }
            : {}),
          insufficient_credits_notice: pageRuntime.insufficientCreditsNotice,
        })
      );
    } catch (error) {
      requestLogger(request.log, 'payment').sys.error(
        { event: 'recharge.plans.unavailable', err: error },
        '充值套餐不可用'
      );
      return reply
        .status(503)
        .send(fail('PAYMENT_PLANS_UNAVAILABLE', '充值套餐暂不可用，请稍后重试'));
    }
  });
}

function registerCreate(
  app: FastifyInstance,
  recharge: RechargeUseCase,
  orders: MiniappPaymentOrderRepository,
  bridge: PaymentCheckoutBridge,
  bridgeHooks: BridgeRouteHooks
) {
  app.post('/api/payment/orders', { preHandler: [requireProductAuth] }, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

    const body = request.body as Partial<CreatePaymentOrderRequest>;
    if (!body.plan_id || !isPaymentType(body.payment_type)) {
      return reply.status(400).send(fail('BAD_REQUEST', 'Invalid payment order request'));
    }

    const log = requestLogger(request.log, 'payment');
    const startedAt = Date.now();
    const returnSurface = resolveBridgeReturnSurface(request);
    const os = classifyPaymentOs(
      typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : undefined
    );
    try {
      const [dbUser, plansConfig, vipStrategy] = await Promise.all([
        getOrCreateDbUserRecord(request.user),
        getPaymentPlansConfig(),
        readVipStrategy(),
      ]);
      const channelEnabled =
        body.payment_type === 'alipay'
          ? plansConfig.paymentChannels.alipay_enabled
          : plansConfig.paymentChannels.wxpay_enabled;
      if (!channelEnabled) {
        const msg =
          body.payment_type === 'wxpay'
            ? '当前暂不支持微信支付，请使用支付宝'
            : '当前支付方式暂不可用，请更换支付方式';
        return reply.status(400).send(fail('PAYMENT_CHANNEL_DISABLED', msg));
      }
      const checkoutResult = resolveSurfaceCheckout(request, orders, recharge);
      if ('disabledMessage' in checkoutResult) {
        return reply.status(503).send(fail('PAYMENT_DISABLED', checkoutResult.disabledMessage));
      }
      const data = await checkoutResult.checkout.createOrder({
        userId: dbUser.id,
        planId: body.plan_id,
        paymentType: body.payment_type,
        log,
        clientIp: paymentClientIp(request),
        clientSurface: returnSurface,
        preloadedPlans: plansConfig.plans,
        preloadedVipStrategy: vipStrategy,
        resolveExtraPlan: (planId) => resolveExtraFirstRechargePlan(planId, dbUser, orders),
      });
      const productType = data.order.product_type ?? 'credits';
      rememberPaymentOrderMeta(data.order.id, {
        paymentType: body.payment_type,
        surface: returnSurface,
        os,
        productType,
        createdAt: Date.parse(data.order.created_at) || Date.now(),
      });
      const payUrl = maybeBridgePaymentUrl({
        bridge,
        orderId: data.order.id,
        paymentType: body.payment_type,
        payUrl: data.pay_url,
        amountCents: data.order.amount_cents,
        returnSurface,
        productType,
        baseUrlOverride: checkoutResult.bridgeBaseUrl,
        log,
        onSettled: bridgeHooks.onBridgeSettled,
      });
      const durationMs = Date.now() - startedAt;
      observePaymentStage({
        stage: 'order_create',
        paymentType: body.payment_type,
        surface: returnSurface,
        os,
        productType,
        outcome: 'succeeded',
        durationMs,
        orderId: data.order.id,
      });
      log.biz.info(
        {
          event: 'recharge.order.create',
          userId: dbUser.id,
          orderId: data.order.id,
          planId: body.plan_id,
          productType,
          paymentType: body.payment_type,
          providerTransactionId: data.order.provider_transaction_id,
          payUrlHost: describeUrlHost(payUrl),
          durationMs,
        },
        '用户创建充值订单'
      );
      return reply.send(ok({ ...data, pay_url: payUrl }));
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      observePaymentStage({
        stage: 'order_create',
        paymentType: body.payment_type,
        surface: returnSurface,
        os,
        outcome: 'failed',
        durationMs,
      });
      log.sys.warn(
        { event: 'recharge.order.create_failed', err: error, planId: body.plan_id, durationMs },
        '创建充值订单失败'
      );
      return sendCreateOrderError(reply, error);
    }
  });
}

function sendCreateOrderError(reply: FastifyReply, error: unknown) {
  if (error instanceof PaymentPlansConfigError) {
    return reply
      .status(503)
      .send(fail('PAYMENT_PLANS_UNAVAILABLE', '充值套餐暂不可用，请稍后重试'));
  }
  if (error instanceof CheckoutError) {
    return reply.status(error.statusCode).send(fail(error.code, error.message));
  }
  if (error instanceof FirstRechargeIneligibleError) {
    return reply.status(400).send(fail('FIRST_RECHARGE_INELIGIBLE', error.message));
  }
  if (error instanceof UnknownPaymentPlanError || error instanceof VipPurchaseDisabledError) {
    return reply.status(400).send(fail('PAYMENT_CREATE_FAILED', error.message));
  }
  return reply.status(500).send(fail('INTERNAL_ERROR', '创建支付订单失败，请稍后重试'));
}

function registerOrderDetail(
  app: FastifyInstance,
  orders: MiniappPaymentOrderRepository,
  gateway: EpayPaymentGateway,
  recharge: RechargeUseCase
) {
  app.get(
    '/api/payment/orders/:id',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

      const { id } = request.params as { id: string };
      const dbUser = await getOrCreateDbUser(request.user);
      let order = await recharge.getOrderForUser(id, dbUser.id);

      if (!order) {
        return reply.status(404).send(fail('NOT_FOUND', 'Payment order not found'));
      }

      // 前端本来就在轮询这个接口，顺手查一次平台单据，到账不必等 Webhook。
      if (
        gateway.configured &&
        (await reconcileWithGateway(
          order,
          gateway,
          orders,
          requestLogger(request.log, 'payment'),
          'query',
          orders
        ))
      ) {
        order = (await recharge.getOrderForUser(id, dbUser.id)) ?? order;
      }

      return reply.send(ok<GetPaymentOrderData>({ order }));
    }
  );
}

function registerOrderList(app: FastifyInstance, orders: MiniappPaymentOrderRepository) {
  app.get('/api/payment/orders', { preHandler: [requireProductAuth] }, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

    const query = request.query as GetPaymentOrdersQuery;
    const status =
      query.status && PAYMENT_STATUSES.includes(query.status) ? query.status : undefined;
    const limit = clampLimit(query.limit);
    const dbUser = await getOrCreateDbUser(request.user);
    const rows = await orders.listByUser({
      userId: dbUser.id,
      status,
      cursor: query.cursor,
      limit: limit + 1,
    });

    const visibleRows = rows.slice(0, limit);
    const nextRow = rows.length > limit ? rows[limit] : undefined;

    return reply.send(
      ok<GetPaymentOrdersData>({
        items: visibleRows.map(toPaymentOrder),
        next_cursor: nextRow?.created_at ?? null,
      })
    );
  });
}

function isPaymentType(value: unknown): value is PaymentType {
  return typeof value === 'string' && PAYMENT_TYPES.includes(value as PaymentType);
}

function clampLimit(limit: unknown): number {
  const parsed = typeof limit === 'string' ? Number.parseInt(limit, 10) : Number(limit);
  if (!Number.isFinite(parsed)) return 20;
  return Math.min(Math.max(parsed, 1), 50);
}

async function resolveExtraFirstRechargePlan(
  planId: string,
  dbUser: { id: string; created_at: string },
  orders: MiniappPaymentOrderRepository
) {
  if (!isFirstRechargePlanId(planId)) return undefined;
  const offer = await resolveFirstRechargeOffer({
    userId: dbUser.id,
    createdAt: dbUser.created_at,
    hasCompletedOrder: () => orders.hasCompletedOrderForUser(dbUser.id),
  });
  if (!offer || offer.plan.id !== planId) throw new FirstRechargeIneligibleError();
  return offer.plan;
}

function describeUrlHost(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return 'invalid';
  }
}

/** 独立 Web / Android 端按各自回跳配置隔离建单网关，未就绪时统一 fail-closed 返回 503。 */
function resolveSurfaceCheckout(
  request: FastifyRequest,
  orders: MiniappPaymentOrderRepository,
  defaultRecharge: RechargeUseCase
): { checkout: RechargeUseCase; bridgeBaseUrl?: string } | { disabledMessage: string } {
  if (!request.user || !isProductSessionUser(request.user)) {
    return { checkout: defaultRecharge };
  }
  const surface = resolveRequestClientSurface(request);
  if (surface === 'android') {
    const android = getAndroidPaymentConfig();
    if (!android) return { disabledMessage: '客户端支付暂未开放，已有订单可继续查询' };
    // Android 端优先使用显式 ANDROID_PAYMENT_BRIDGE_BASE_URL，否则直接复用 ANDROID_PAYMENT_RETURN_URL 同源
    // （如 https://api.themijing.com/api/payment/bridge?t=<无状态票据>），不借道 Web 域名也不回退 Railway 默认域。
    const bridgeBaseUrl =
      config.payment.bridge.androidBaseUrl ||
      `${new URL(android.returnUrl).origin}/api/payment/bridge`;
    return {
      checkout: new RechargeUseCase(
        orders,
        new EpayPaymentGateway({ returnUrl: android.returnUrl }),
        orders
      ),
      bridgeBaseUrl,
    };
  }
  const web = getWebPaymentConfig();
  if (!web) return { disabledMessage: '网页支付暂未开放，已有订单可继续查询' };
  return {
    checkout: new RechargeUseCase(
      orders,
      new EpayPaymentGateway({ returnUrl: web.returnUrl }),
      orders
    ),
  };
}

function resolveBridgeReturnSurface(request: FastifyRequest): BridgeReturnSurface {
  if (!request.user || !isProductSessionUser(request.user)) return 'telegram';
  const surface = resolveRequestClientSurface(request);
  if (surface === 'android') return 'android';
  return 'web';
}
