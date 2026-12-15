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
  GetPaymentBridgeStatusData,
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
  resolveBridgeBaseUrl,
  type BridgeReturnSurface,
} from '../infrastructure/payment/payment-checkout-bridge.js';
import { renderBridgeExpiredPage, renderPaymentBridgePage } from './payment-bridge-page.js';
import { buildBridgeReturnContext, registerPaymentCallbacks } from './payment-callbacks.js';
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
  registerPlans(app, orders);
  registerCreate(app, recharge, orders, bridge);
  registerBridgePage(app, bridge, orders, gateway);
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
      let firstRechargeOffer = null;
      if (request.user) {
        reply.header('Cache-Control', 'private, no-store');
        try {
          const dbUser = await getOrCreateDbUserRecord(request.user);
          if (dbUser.id && dbUser.created_at) {
            firstRechargeOffer = await resolveFirstRechargeOffer({
              userId: dbUser.id,
              createdAt: dbUser.created_at,
              hasCompletedOrder: () => orders.hasCompletedOrderForUser(dbUser.id),
            });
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
  bridge: PaymentCheckoutBridge
) {
  app.post('/api/payment/orders', { preHandler: [requireProductAuth] }, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

    const body = request.body as Partial<CreatePaymentOrderRequest>;
    if (!body.plan_id || !isPaymentType(body.payment_type)) {
      return reply.status(400).send(fail('BAD_REQUEST', 'Invalid payment order request'));
    }

    const log = requestLogger(request.log, 'payment');
    const startedAt = Date.now();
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
        preloadedPlans: plansConfig.plans,
        preloadedVipStrategy: vipStrategy,
        resolveExtraPlan: async (planId) => {
          if (!isFirstRechargePlanId(planId)) return undefined;
          const offer = await resolveFirstRechargeOffer({
            userId: dbUser.id,
            createdAt: dbUser.created_at,
            hasCompletedOrder: () => orders.hasCompletedOrderForUser(dbUser.id),
          });
          if (!offer || offer.plan.id !== planId) {
            throw new FirstRechargeIneligibleError();
          }
          return offer.plan;
        },
      });
      const payUrl = maybeBridgePaymentUrl({
        bridge,
        orderId: data.order.id,
        paymentType: body.payment_type,
        payUrl: data.pay_url,
        amountCents: data.order.amount_cents,
        returnSurface: resolveBridgeReturnSurface(request),
        baseUrlOverride: checkoutResult.bridgeBaseUrl,
        log,
      });
      log.biz.info(
        {
          event: 'recharge.order.create',
          userId: dbUser.id,
          orderId: data.order.id,
          planId: body.plan_id,
          productType: data.order.product_type,
          paymentType: body.payment_type,
          providerTransactionId: data.order.provider_transaction_id,
          payUrlHost: describeUrlHost(payUrl),
          durationMs: Date.now() - startedAt,
        },
        '用户创建充值订单'
      );
      return reply.send(ok({ ...data, pay_url: payUrl }));
    } catch (error) {
      log.sys.warn(
        {
          event: 'recharge.order.create_failed',
          err: error,
          planId: body.plan_id,
          durationMs: Date.now() - startedAt,
        },
        '创建充值订单失败'
      );
      if (error instanceof PaymentPlansConfigError) {
        return reply
          .status(503)
          .send(fail('PAYMENT_PLANS_UNAVAILABLE', '充值套餐暂不可用，请稍后重试'));
      }
      if (error instanceof CheckoutError)
        return reply.status(error.statusCode).send(fail(error.code, error.message));
      if (error instanceof FirstRechargeIneligibleError)
        return reply.status(400).send(fail('FIRST_RECHARGE_INELIGIBLE', error.message));
      if (error instanceof UnknownPaymentPlanError || error instanceof VipPurchaseDisabledError)
        return reply.status(400).send(fail('PAYMENT_CREATE_FAILED', error.message));
      return reply.status(500).send(fail('INTERNAL_ERROR', '创建支付订单失败，请稍后重试'));
    }
  });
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

function registerBridgePage(
  app: FastifyInstance,
  bridge: PaymentCheckoutBridge,
  orders: MiniappPaymentOrderRepository,
  gateway: EpayPaymentGateway
) {
  const handleBridge = async (token: string, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    const resolved = token ? await bridge.resolveToken(token) : null;
    if (!resolved) {
      return reply.status(410).type('text/html; charset=utf-8').send(renderBridgeExpiredPage());
    }
    if (resolved.status === 'fallback') {
      return reply.redirect(resolved.fallbackUrl, 302);
    }
    const ttlMs = resolved.payload.kind === 'wechat_deeplink' ? 10 * 60 * 1_000 : 15 * 60 * 1_000;
    const isRevisit = Date.now() - (resolved.payload.expiresAt - ttlMs) > 5_000;
    const [returnCtx, existingOrder] = await Promise.all([
      buildBridgeReturnContext(resolved.payload, token),
      isRevisit
        ? orders.findById(resolved.payload.orderId).catch(() => null)
        : Promise.resolve(null),
    ]);
    const alreadyPaid = existingOrder?.status === 'completed';
    if (alreadyPaid && returnCtx.returnSurface === 'web' && returnCtx.returnUrl) {
      return reply.redirect(returnCtx.returnUrl, 302);
    }
    // PC 扫码：支付宝优先官方 WAP 链接；否则用本桥接页绝对地址，手机打开后走移动端拉起逻辑。
    const scanUrl =
      (resolved.payload.kind === 'alipay_form' ? (resolved.payload.wapPayUrl ?? null) : null) ??
      absoluteBridgeScanUrl(token);
    return reply
      .type('text/html; charset=utf-8')
      .send(renderPaymentBridgePage(resolved.payload, { ...returnCtx, alreadyPaid, scanUrl }));
  };

  // 桥接页切回/扫码轮询接口：仅凭加密票据查单，只返回非敏感状态，不泄露用户或金额。
  app.get('/api/payment/bridge/status', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Content-Type-Options', 'nosniff');
    const query = request.query as { t?: unknown };
    const token = typeof query.t === 'string' ? query.t : '';
    const target = token ? bridge.inspectToken(token) : null;
    if (!target) {
      return reply.status(410).send(fail('BRIDGE_TOKEN_EXPIRED', '支付链接已失效'));
    }
    let order = await orders.findById(target.orderId);
    if (!order) {
      return reply.status(404).send(fail('NOT_FOUND', 'Payment order not found'));
    }
    if (gateway.configured) {
      try {
        const log = requestLogger(request.log, 'payment');
        if (await reconcileWithGateway(order, gateway, orders, log, 'query', orders)) {
          order = (await orders.findById(target.orderId)) ?? order;
        }
      } catch (err) {
        requestLogger(request.log, 'payment').sys.warn(
          { event: 'payment.bridge.status_reconcile_failed', orderId: target.orderId, err },
          '桥接页状态查单触发对账失败'
        );
      }
    }
    return reply.send(
      ok<GetPaymentBridgeStatusData>({
        status: order.status,
        paid: order.status === 'completed',
      })
    );
  });

  // 主入口用 query ?t=，规避 Fastify 默认 maxParamLength=100 对长无状态票据的 404 限制。
  app.get('/api/payment/bridge', async (request, reply) => {
    const query = request.query as { t?: unknown };
    const token = typeof query.t === 'string' ? query.t : '';
    return handleBridge(token, reply);
  });

  app.get('/api/payment/bridge/:token', async (request, reply) => {
    const { token } = request.params as { token: string };
    return handleBridge(token, reply);
  });
}

function maybeBridgePaymentUrl(input: {
  bridge: PaymentCheckoutBridge;
  orderId: string;
  paymentType: PaymentType;
  payUrl: string;
  amountCents: number;
  returnSurface: BridgeReturnSurface;
  baseUrlOverride?: string;
  log: ReturnType<typeof requestLogger>;
}): string {
  const prepared = input.bridge.preparePaymentUrl({
    orderId: input.orderId,
    paymentType: input.paymentType,
    payUrl: input.payUrl,
    amountCents: input.amountCents,
    returnSurface: input.returnSurface,
    baseUrlOverride: input.baseUrlOverride,
    onSettled: (summary) => {
      if (summary.bridged) {
        input.log.biz.info(
          {
            event: 'payment.bridge.wrapped',
            orderId: input.orderId,
            paymentType: input.paymentType,
            bridgeKind: summary.kind,
            targetHost: summary.targetHost,
            ...(summary.wechatRedirectApplied !== undefined
              ? { wechatRedirectApplied: summary.wechatRedirectApplied }
              : {}),
            durationMs: summary.durationMs,
          },
          '支付中转页已解包为自有域名桥接'
        );
        return;
      }
      input.log.sys.warn(
        {
          event: 'payment.bridge.fallback',
          orderId: input.orderId,
          paymentType: input.paymentType,
          reason: summary.reason,
          durationMs: summary.durationMs,
        },
        '支付中转页解包降级回原始链接'
      );
    },
  });
  if (!prepared.prepared && prepared.reason !== 'disabled') {
    input.log.sys.warn(
      {
        event: 'payment.bridge.fallback',
        orderId: input.orderId,
        paymentType: input.paymentType,
        reason: prepared.reason,
        durationMs: 0,
      },
      '支付中转页未启用桥接，使用原始链接'
    );
  }
  return prepared.url;
}

function describeUrlHost(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return 'invalid';
  }
}

/** 桥接页绝对地址，供 PC 端生成可扫二维码（手机打开后走移动端拉起）。 */
function absoluteBridgeScanUrl(token: string): string | null {
  if (!token) return null;
  const base = resolveBridgeBaseUrl(
    config.payment.bridge.baseUrl,
    config.payment.notifyUrl,
    config.payment.returnUrl
  );
  if (!base) return null;
  try {
    const url = new URL(base);
    url.search = '';
    url.hash = '';
    url.searchParams.set('t', token);
    return url.toString();
  } catch {
    return null;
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
