import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  fail,
  ok,
  type GetPaymentBridgeStatusData,
  type PaymentProductType,
  type PaymentType,
} from '@miniapp/shared';
import { config } from '../platform/config.js';
import { requestLogger } from '../lib/logger.js';
import { reconcileWithGateway } from '../features/payment/usecases/PaymentSettlement.js';
import type { MiniappPaymentOrderRepository } from '../infrastructure/repositories/MiniappPaymentOrderRepository.js';
import type { EpayPaymentGateway } from '../infrastructure/payment/EpayPaymentGateway.js';
import {
  PaymentCheckoutBridge,
  resolveBridgeBaseUrl,
  type BridgeOutcomeSummary,
  type BridgeReturnSurface,
} from '../infrastructure/payment/payment-checkout-bridge.js';
import {
  ALIPAY_BRIDGE_TTL_MS,
  WECHAT_BRIDGE_TTL_MS,
} from '../infrastructure/payment/payment-checkout-bridge-unwrap.js';
import { renderBridgeExpiredPage, renderPaymentBridgePage } from './payment-bridge-page.js';
import { buildBridgeReturnContext } from './payment-callbacks.js';

export interface BridgeRouteHooks {
  onBridgeServed?: (input: {
    request: FastifyRequest;
    token: string;
    orderId?: string;
    paymentType?: PaymentType;
    returnSurface?: BridgeReturnSurface;
    productType?: PaymentProductType;
    createdAt?: number;
    cacheHit?: boolean;
    status: 'ready' | 'fallback' | 'expired';
    reason?: string;
    durationMs: number;
  }) => void;
  onBridgeSettled?: (input: {
    orderId: string;
    paymentType: PaymentType;
    returnSurface: BridgeReturnSurface;
    productType: PaymentProductType;
    summary: BridgeOutcomeSummary;
  }) => void;
}

export function registerBridgePage(
  app: FastifyInstance,
  bridge: PaymentCheckoutBridge,
  orders: MiniappPaymentOrderRepository,
  gateway: EpayPaymentGateway,
  hooks: BridgeRouteHooks = {}
) {
  registerBridgeStatusRoute(app, bridge, orders, gateway);

  // 主入口用 query ?t=，规避 Fastify 默认 maxParamLength=100 对长无状态票据的 404 限制。
  app.get('/api/payment/bridge', async (request, reply) => {
    const query = request.query as { t?: unknown };
    const token = typeof query.t === 'string' ? query.t : '';
    return handleBridgePageRequest(request, reply, token, bridge, orders, hooks);
  });

  app.get('/api/payment/bridge/:token', async (request, reply) => {
    const { token } = request.params as { token: string };
    return handleBridgePageRequest(request, reply, token, bridge, orders, hooks);
  });
}

async function handleBridgePageRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  token: string,
  bridge: PaymentCheckoutBridge,
  orders: MiniappPaymentOrderRepository,
  hooks: BridgeRouteHooks
) {
  const startedAt = Date.now();
  const log = requestLogger(request.log, 'payment');
  reply.header('Cache-Control', 'no-store');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Frame-Options', 'DENY');
  const inspected = token ? bridge.inspectToken(token) : null;
  const resolved = token ? await bridge.resolveToken(token) : null;
  const durationMs = Date.now() - startedAt;

  if (!resolved) {
    log.biz.info(
      { event: 'payment.bridge.served', bridgeStatus: 'expired', durationMs },
      '支付桥接页访问（已过期）'
    );
    hooks.onBridgeServed?.({ request, token, status: 'expired', durationMs });
    return reply.status(410).type('text/html; charset=utf-8').send(renderBridgeExpiredPage());
  }
  if (resolved.status === 'fallback') {
    log.sys.warn(
      {
        event: 'payment.bridge.served',
        orderId: inspected?.orderId,
        paymentType: inspected?.paymentType,
        returnSurface: inspected?.returnSurface,
        bridgeStatus: 'fallback',
        reason: resolved.reason,
        cacheHit: resolved.cacheHit ?? false,
        durationMs,
      },
      '支付桥接页访问（降级跳转）'
    );
    hooks.onBridgeServed?.({
      request,
      token,
      orderId: inspected?.orderId,
      paymentType: inspected?.paymentType,
      returnSurface: inspected?.returnSurface,
      productType: inspected?.productType,
      createdAt: inspected?.createdAt,
      cacheHit: resolved.cacheHit,
      status: 'fallback',
      reason: resolved.reason,
      durationMs,
    });
    return reply.redirect(resolved.fallbackUrl, 302);
  }

  const ttlMs =
    resolved.payload.kind === 'wechat_deeplink' ? WECHAT_BRIDGE_TTL_MS : ALIPAY_BRIDGE_TTL_MS;
  const isRevisit = Date.now() - (resolved.payload.expiresAt - ttlMs) > 5_000;
  const [returnCtx, existingOrder] = await Promise.all([
    buildBridgeReturnContext(resolved.payload, token),
    isRevisit ? orders.findById(resolved.payload.orderId).catch(() => null) : Promise.resolve(null),
  ]);
  const alreadyPaid = existingOrder?.status === 'completed';
  const paymentType: PaymentType = resolved.payload.kind === 'wechat_deeplink' ? 'wxpay' : 'alipay';
  const totalDurationMs = Date.now() - startedAt;
  const surface = returnCtx.returnSurface ?? resolved.payload.returnSurface ?? 'telegram';

  log.biz.info(
    {
      event: 'payment.bridge.served',
      orderId: resolved.payload.orderId,
      paymentType,
      returnSurface: surface,
      bridgeStatus: alreadyPaid ? 'already_paid' : 'ready',
      cacheHit: resolved.cacheHit ?? false,
      wapRedirectResolved:
        resolved.payload.kind === 'alipay_form' ? Boolean(resolved.payload.wapPayUrl) : undefined,
      durationMs: totalDurationMs,
    },
    '支付桥接页渲染完成'
  );
  hooks.onBridgeServed?.({
    request,
    token,
    orderId: resolved.payload.orderId,
    paymentType,
    returnSurface: surface,
    productType: inspected?.productType,
    createdAt: inspected?.createdAt,
    cacheHit: resolved.cacheHit,
    status: 'ready',
    durationMs: totalDurationMs,
  });

  if (alreadyPaid && returnCtx.returnSurface === 'web' && returnCtx.returnUrl) {
    return reply.redirect(returnCtx.returnUrl, 302);
  }
  const scanUrl =
    (resolved.payload.kind === 'alipay_form' ? (resolved.payload.wapPayUrl ?? null) : null) ??
    absoluteBridgeScanUrl(token);
  return reply.type('text/html; charset=utf-8').send(
    renderPaymentBridgePage(resolved.payload, {
      ...returnCtx,
      alreadyPaid,
      scanUrl,
      telemetryToken: token,
    })
  );
}

function registerBridgeStatusRoute(
  app: FastifyInstance,
  bridge: PaymentCheckoutBridge,
  orders: MiniappPaymentOrderRepository,
  gateway: EpayPaymentGateway
) {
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
}

export function maybeBridgePaymentUrl(input: {
  bridge: PaymentCheckoutBridge;
  orderId: string;
  paymentType: PaymentType;
  payUrl: string;
  amountCents: number;
  returnSurface: BridgeReturnSurface;
  productType?: PaymentProductType;
  baseUrlOverride?: string;
  log: ReturnType<typeof requestLogger>;
  onSettled?: BridgeRouteHooks['onBridgeSettled'];
}): string {
  const productType = input.productType ?? 'credits';
  const prepared = input.bridge.preparePaymentUrl({
    orderId: input.orderId,
    paymentType: input.paymentType,
    payUrl: input.payUrl,
    amountCents: input.amountCents,
    returnSurface: input.returnSurface,
    productType,
    baseUrlOverride: input.baseUrlOverride,
    onSettled: (summary) => {
      input.onSettled?.({
        orderId: input.orderId,
        paymentType: input.paymentType,
        returnSurface: input.returnSurface,
        productType,
        summary,
      });
      if (summary.bridged) {
        input.log.biz.info(
          {
            event: 'payment.bridge.wrapped',
            orderId: input.orderId,
            paymentType: input.paymentType,
            returnSurface: input.returnSurface,
            bridgeKind: summary.kind,
            targetHost: summary.targetHost,
            ...(summary.kyrenFetchMs !== undefined ? { kyrenFetchMs: summary.kyrenFetchMs } : {}),
            ...(summary.alipayRedirectMs !== undefined
              ? { alipayRedirectMs: summary.alipayRedirectMs }
              : {}),
            ...(summary.wechatRedirectMs !== undefined
              ? { wechatRedirectMs: summary.wechatRedirectMs }
              : {}),
            ...(summary.wapRedirectResolved !== undefined
              ? { wapRedirectResolved: summary.wapRedirectResolved }
              : {}),
            ...(summary.wapRedirectReason ? { wapRedirectReason: summary.wapRedirectReason } : {}),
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
          returnSurface: input.returnSurface,
          reason: summary.reason,
          ...(summary.kyrenFetchMs !== undefined ? { kyrenFetchMs: summary.kyrenFetchMs } : {}),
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
        returnSurface: input.returnSurface,
        reason: prepared.reason,
        durationMs: 0,
      },
      '支付中转页未启用桥接，使用原始链接'
    );
  }
  return prepared.url;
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
