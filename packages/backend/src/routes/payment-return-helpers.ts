import type { FastifyInstance } from 'fastify';
import { requestLogger } from '../lib/logger.js';
import { config } from '../platform/config.js';
import { EpayPaymentGateway } from '../infrastructure/payment/EpayPaymentGateway.js';
import type { MiniappPaymentOrderRepository } from '../infrastructure/repositories/MiniappPaymentOrderRepository.js';
import { reconcileWithGateway } from '../features/payment/usecases/PaymentSettlement.js';
import { recordPaymentOperationEvent } from '../features/payment/usecases/PaymentOperationEvents.js';
import { lookupPaymentOrderMeta, observePaymentReturn } from '../lib/payment-telemetry.js';
import { getAndroidPaymentConfig, getProductAuthConfig } from '../platform/runtime-config.js';
import type { BridgeReturnSurface } from '../infrastructure/payment/payment-checkout-bridge-token.js';
import {
  issueReturnTelemetryToken,
  returnTelemetrySecret,
} from '../infrastructure/payment/payment-return-telemetry-token.js';
import type { ReturnPageTelemetry } from './payment-return-telemetry-script.js';
import {
  androidReturnTargets,
  externalPaymentReturnUrl,
  renderAndroidReturnPage,
  renderAndroidWalletHandoffPage,
  renderWebWalletReturnPage,
} from './payment-return-page.js';

export const RETURN_RECONCILE_WALLET_BUDGET_MS = 1_500;
export const RETURN_RECONCILE_EXTERNAL_BUDGET_MS = 1_200;

export interface BudgetedReconcileResult {
  paid: boolean;
  timedOut: boolean;
  order: Awaited<ReturnType<MiniappPaymentOrderRepository['findById']>>;
}

export function walletBrowser(userAgent: string): 'alipay' | 'wechat' | null {
  if (/AlipayClient|AliApp\(AP/i.test(userAgent)) return 'alipay';
  if (/MicroMessenger/i.test(userAgent)) return 'wechat';
  return null;
}

/**
 * 回跳页埋点票据。渠道只在订单或本机下单记录可得时签发；两者都没有（对账超时且跨实例）就不埋点，
 * 宁可缺样本也不把未知渠道记成默认值。
 */
export function returnPageTelemetry(input: {
  orderId: string | null;
  order: BudgetedReconcileResult['order'];
  surface: BridgeReturnSurface;
  launchMode: ReturnPageTelemetry['launchMode'];
}): ReturnPageTelemetry | undefined {
  if (!input.orderId) return undefined;
  const meta = lookupPaymentOrderMeta(input.orderId);
  const paymentType = input.order?.payment_type ?? meta?.paymentType;
  if (!paymentType) return undefined;
  const orderCreatedAt = input.order?.created_at ? Date.parse(input.order.created_at) : NaN;
  const token = issueReturnTelemetryToken(
    {
      orderId: input.orderId,
      paymentType,
      productType: input.order?.product_type ?? meta?.productType ?? 'credits',
      returnSurface: input.surface,
      createdAt: Number.isFinite(orderCreatedAt) ? orderCreatedAt : meta?.createdAt,
    },
    returnTelemetrySecret()
  );
  return token ? { token, launchMode: input.launchMode } : undefined;
}

export function isSafePaymentOrderId(value: string | undefined): value is string {
  return Boolean(value && value.length <= 200 && /^[A-Za-z0-9_-]+$/.test(value));
}

export function deriveReturnUrlFromNotify(notifyUrl: string): string {
  try {
    const url = new URL(notifyUrl);
    return url.protocol === 'https:' ? `${url.origin}/api/payment/return` : '';
  } catch {
    return '';
  }
}

export function deriveAndroidReturnUrlFromNotify(notifyUrl: string): string {
  const base = deriveReturnUrlFromNotify(notifyUrl);
  return base ? `${base}/android` : '';
}

/**
 * 回跳页有界对账：超过预算立刻放行渲染，避免第三方查单抖动拖慢回跳首屏；
 * 超时后底层查单继续在后台完成入账，不取消已发起的对账请求。
 */
export async function reconcileWithinBudget(
  orderId: string | null,
  orders: MiniappPaymentOrderRepository,
  gateway: EpayPaymentGateway,
  log: ReturnType<typeof requestLogger>,
  budgetMs: number,
  failEvent: string,
  failMsg: string
): Promise<BudgetedReconcileResult> {
  if (!orderId || !gateway.configured) {
    return { paid: false, timedOut: false, order: null };
  }
  const work = (async (): Promise<BudgetedReconcileResult> => {
    try {
      let order = await orders.findById(orderId);
      if (!order) return { paid: false, timedOut: false, order: null };
      if (await reconcileWithGateway(order, gateway, orders, log, 'query', orders)) {
        order = (await orders.findById(orderId)) ?? order;
      }
      return { paid: order.status === 'completed', timedOut: false, order };
    } catch (error) {
      log.sys.error({ event: failEvent, orderId, err: error }, failMsg);
      return { paid: false, timedOut: false, order: null };
    }
  })();

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<BudgetedReconcileResult>((resolve) => {
        timer = setTimeout(() => {
          resolve({ paid: false, timedOut: true, order: null });
        }, budgetMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function registerWebReturnRoute(
  app: FastifyInstance,
  orders: MiniappPaymentOrderRepository,
  gateway: EpayPaymentGateway
) {
  // return only restores the owned order page; it never settles an order directly from query params.
  app.get('/api/payment/return/web', async (request, reply) => {
    const startedAt = Date.now();
    const log = requestLogger(request.log, 'payment');
    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');
    const authConfig = getProductAuthConfig();
    if (!authConfig.origins.includes(authConfig.webOrigin))
      return reply.status(503).type('text/plain').send('Web return unavailable');
    const query = request.query as { order_id?: unknown; out_trade_no?: unknown };
    const candidate = query.order_id ?? query.out_trade_no;
    const orderId =
      typeof candidate === 'string' && isSafePaymentOrderId(candidate) ? candidate : null;
    recordPaymentOperationEvent(orders, log, {
      event_key: `return_web:${orderId ?? 'unknown'}:${Date.now()}`,
      order_id: orderId,
      user_id: null,
      event_kind: 'return',
      stage: 'callback',
      outcome: orderId ? 'succeeded' : 'failed',
      source: 'gateway',
      trigger: 'return',
      error_class: orderId ? null : 'missing_order_id',
      occurred_at: new Date().toISOString(),
    });
    const userAgent =
      typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : '';
    const wallet = walletBrowser(userAgent);
    const path = orderId
      ? `/profile/recharge/${encodeURIComponent(orderId)}?payment=returned`
      : '/profile/orders?payment=returned';
    const targetUrl = new URL(path, authConfig.webOrigin).toString();

    // 外部普通浏览器（Safari/Chrome）直接 302 跳回订单页，避免同步查单与中间 HTML 解析拖慢回跳；
    // 后台顺手触发一次非阻塞查单，目标订单页挂载后也会立即 GET /api/payment/orders/:id 查单。
    if (!wallet) {
      if (orderId && gateway.configured) {
        void orders
          .findById(orderId)
          .then((order) =>
            order ? reconcileWithGateway(order, gateway, orders, log, 'query', orders) : false
          )
          .catch((error) => {
            log.sys.error(
              { event: 'payment.return.query_failed', orderId, err: error },
              '网页回跳后台查单失败'
            );
          });
      }
      const durationMs = Date.now() - startedAt;
      observePaymentReturn({
        surface: 'web',
        userAgent,
        orderId,
        order: null,
        timedOut: false,
        durationMs,
      });
      log.biz.info(
        {
          event: 'payment.return.served',
          surface: 'web',
          orderId,
          wallet: 'browser',
          paid: false,
          reconcileTimedOut: false,
          durationMs,
        },
        'Web 支付回跳页重定向'
      );
      return reply.redirect(targetUrl, 302);
    }

    const reconciled = await reconcileWithinBudget(
      orderId,
      orders,
      gateway,
      log,
      RETURN_RECONCILE_WALLET_BUDGET_MS,
      'payment.return.query_failed',
      '网页回跳查单失败'
    );
    const durationMs = Date.now() - startedAt;
    observePaymentReturn({
      surface: 'web',
      userAgent,
      orderId,
      order: reconciled.order,
      timedOut: reconciled.timedOut,
      durationMs,
    });
    log.biz.info(
      {
        event: 'payment.return.served',
        surface: 'web',
        orderId,
        wallet,
        paid: reconciled.paid,
        reconcileTimedOut: reconciled.timedOut,
        durationMs,
      },
      'Web 钱包内置浏览器支付回跳页访问'
    );
    const telemetry = returnPageTelemetry({
      orderId,
      order: reconciled.order,
      surface: 'web',
      launchMode: 'wallet_handoff',
    });
    return reply
      .type('text/html; charset=utf-8')
      .send(renderWebWalletReturnPage({ targetUrl, wallet, paid: reconciled.paid, telemetry }));
  });
}

export function registerAndroidPaymentReturn(
  app: FastifyInstance,
  { orders, gateway }: { orders: MiniappPaymentOrderRepository; gateway: EpayPaymentGateway }
) {
  // Android 侧载 APK 支付回跳页：尝试有界对账（超预算不阻塞），随后唤回应用回到原页面。
  app.get('/api/payment/return/android', async (request, reply) => {
    const startedAt = Date.now();
    const log = requestLogger(request.log, 'payment');
    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'"
    );
    const query = request.query as {
      order_id?: unknown;
      out_trade_no?: unknown;
      external?: unknown;
    };
    const candidate = query.order_id ?? query.out_trade_no;
    const safeOrderId =
      typeof candidate === 'string' && isSafePaymentOrderId(candidate) ? candidate : null;
    recordPaymentOperationEvent(orders, log, {
      event_key: `return_android:${safeOrderId ?? 'unknown'}:${Date.now()}`,
      order_id: safeOrderId,
      user_id: null,
      event_kind: 'return',
      stage: 'callback',
      outcome: safeOrderId ? 'succeeded' : 'failed',
      source: 'gateway',
      trigger: 'return',
      error_class: safeOrderId ? null : 'missing_order_id',
      occurred_at: new Date().toISOString(),
    });
    const userAgent =
      typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : '';
    const wallet = walletBrowser(userAgent);
    const isExternal = query.external === '1';
    const budgetMs =
      wallet && !isExternal
        ? RETURN_RECONCILE_WALLET_BUDGET_MS
        : RETURN_RECONCILE_EXTERNAL_BUDGET_MS;
    const reconciled = await reconcileWithinBudget(
      safeOrderId,
      orders,
      gateway,
      log,
      budgetMs,
      'payment.return.android.query_failed',
      'Android 回跳查单失败'
    );
    const paid = reconciled.paid;
    const durationMs = Date.now() - startedAt;
    observePaymentReturn({
      surface: 'android',
      userAgent,
      orderId: safeOrderId,
      order: reconciled.order,
      timedOut: reconciled.timedOut,
      durationMs,
    });
    const outcome = safeOrderId ? 'succeeded' : 'rejected';
    log.biz[safeOrderId ? 'info' : 'warn'](
      {
        event: 'payment.return.android',
        outcome,
        orderId: safeOrderId,
        wallet: wallet ?? 'browser',
        paid,
        reconcileTimedOut: reconciled.timedOut,
        durationMs,
      },
      'Android 支付回跳页访问'
    );
    const targets = androidReturnTargets(safeOrderId);
    const inWallet = Boolean(wallet && !isExternal);
    const telemetry = returnPageTelemetry({
      orderId: safeOrderId,
      order: reconciled.order,
      surface: 'android',
      launchMode: inWallet ? 'wallet_handoff' : 'return_android',
    });
    if (wallet && inWallet) {
      const baseReturnUrl =
        getAndroidPaymentConfig()?.returnUrl ||
        deriveAndroidReturnUrlFromNotify(config.payment.notifyUrl);
      const externalUrl =
        (baseReturnUrl ? externalPaymentReturnUrl(baseReturnUrl, safeOrderId) : null) ??
        targets.deepLink;
      return reply
        .type('text/html; charset=utf-8')
        .send(renderAndroidWalletHandoffPage({ externalUrl, wallet, paid, telemetry }));
    }
    return reply
      .type('text/html; charset=utf-8')
      .send(renderAndroidReturnPage({ ...targets, paid, telemetry }));
  });
}
