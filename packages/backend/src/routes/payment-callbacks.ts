import type { FastifyInstance } from 'fastify';
import { requestLogger } from '../lib/logger.js';
import { config } from '../platform/config.js';
import { EpayPaymentGateway } from '../infrastructure/payment/EpayPaymentGateway.js';
import type { MiniappPaymentOrderRepository } from '../infrastructure/repositories/MiniappPaymentOrderRepository.js';
import { reconcileWithGateway } from '../features/payment/usecases/PaymentSettlement.js';
import { handleEpayNotification } from '../features/payment/usecases/EpayNotification.js';
import { recordPaymentOperationEvent } from '../features/payment/usecases/PaymentOperationEvents.js';
import { clientFetch } from '../platform/observability/fetch.js';
import { getAndroidPaymentConfig, getProductAuthConfig } from '../platform/runtime-config.js';
import type { BridgeReturnContext } from './payment-bridge-page.js';
import type { PaymentBridgePayload } from '../infrastructure/payment/payment-checkout-bridge.js';
import {
  androidReturnTargets,
  externalPaymentReturnUrl,
  renderAndroidReturnPage,
  renderAndroidWalletHandoffPage,
  renderTelegramLaunchPage,
  renderTelegramUnavailablePage,
  renderWalletHandoffPage,
  renderWebWalletReturnPage,
  telegramReturnTargets,
} from './payment-return-page.js';

const fetch = clientFetch('payment.callback_forward', 'http');

export function registerPaymentCallbacks(
  app: FastifyInstance,
  deps: {
    orders: MiniappPaymentOrderRepository;
    gateway: EpayPaymentGateway;
  }
) {
  const { orders, gateway } = deps;
  registerWebReturnRoute(app, orders, gateway);
  registerAndroidPaymentReturn(app, { orders, gateway });
  // provider GET callback; no user session, verified MD5 and order identity.
  app.get('/api/payment/notify/ttzf', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const query = request.raw.url?.split('?').slice(1).join('?') ?? '';
    const result = await handleEpayNotification(query, {
      gateway,
      orders,
      events: orders,
      log: requestLogger(request.log, 'payment'),
    });
    return reply.status(result.status).type('text/plain').send(result.body);
  });

  app.get('/api/payment/return', async (request, reply) => {
    const log = requestLogger(request.log, 'payment');
    const query = request.query as {
      order_id?: unknown;
      out_trade_no?: unknown;
      external?: unknown;
    };
    const rawOrderId = query.order_id ?? query.out_trade_no;
    const orderId =
      typeof rawOrderId === 'string' && isSafePaymentOrderId(rawOrderId) ? rawOrderId : null;

    recordPaymentOperationEvent(orders, log, {
      event_key: `return:${orderId ?? 'unknown'}:${Date.now()}`,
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

    let paid = false;
    if (orderId && gateway.configured) {
      try {
        let order = await orders.findById(orderId);
        if (order) {
          if (await reconcileWithGateway(order, gateway, orders, log, 'query', orders)) {
            order = (await orders.findById(orderId)) ?? order;
          }
          paid = order.status === 'completed';
        }
      } catch (error) {
        // 回跳的首要职责是把用户送回 MiniApp，查单失败不能卡住导航。
        log.sys.error(
          { event: 'payment.return.query_failed', orderId, err: error },
          '回跳查单失败'
        );
      }
    }

    const botUsername = await resolveTelegramBotUsername();
    const userAgent =
      typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : '';
    const wallet = walletBrowser(userAgent);

    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');
    if (botUsername && wallet) {
      const targets = telegramReturnTargets({
        botUsername,
        shortName: resolveMiniappShortName(),
        orderId,
      });
      const externalUrl =
        externalPaymentReturnUrl(config.payment.returnUrl, orderId) ?? targets.webUrl;
      return reply.type('text/html; charset=utf-8').send(
        renderWalletHandoffPage({
          externalUrl,
          wallet,
          paid,
          telegramUrl: targets.webUrl,
        })
      );
    }
    if (botUsername && !wallet) {
      return reply.type('text/html; charset=utf-8').send(
        renderTelegramLaunchPage({
          ...telegramReturnTargets({
            botUsername,
            shortName: resolveMiniappShortName(),
            orderId,
          }),
          paid,
        })
      );
    }
    // 网页版没有 Telegram 登录态，回跳不能把它打开。
    return reply.type('text/html; charset=utf-8').send(renderTelegramUnavailablePage());
  });
}

function registerWebReturnRoute(
  app: FastifyInstance,
  orders: MiniappPaymentOrderRepository,
  gateway: EpayPaymentGateway
) {
  // return only restores the owned order page; it never settles an order directly from query params.
  app.get('/api/payment/return/web', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');
    const authConfig = getProductAuthConfig();
    if (!authConfig.origins.includes(authConfig.webOrigin))
      return reply.status(503).type('text/plain').send('Web return unavailable');
    const query = request.query as { order_id?: unknown; out_trade_no?: unknown };
    const candidate = query.order_id ?? query.out_trade_no;
    const orderId =
      typeof candidate === 'string' && isSafePaymentOrderId(candidate) ? candidate : null;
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
        const log = requestLogger(request.log, 'payment');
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
      return reply.redirect(targetUrl, 302);
    }

    let paid = false;
    if (orderId && gateway.configured) {
      const log = requestLogger(request.log, 'payment');
      try {
        let order = await orders.findById(orderId);
        if (order) {
          if (await reconcileWithGateway(order, gateway, orders, log, 'query', orders)) {
            order = (await orders.findById(orderId)) ?? order;
          }
          paid = order.status === 'completed';
        }
      } catch (error) {
        log.sys.error(
          { event: 'payment.return.query_failed', orderId, err: error },
          '网页回跳查单失败'
        );
      }
    }
    return reply
      .type('text/html; charset=utf-8')
      .send(renderWebWalletReturnPage({ targetUrl, wallet, paid }));
  });
}

function walletBrowser(userAgent: string): 'alipay' | 'wechat' | null {
  if (/AlipayClient|AliApp\(AP/i.test(userAgent)) return 'alipay';
  if (/MicroMessenger/i.test(userAgent)) return 'wechat';
  return null;
}

function registerAndroidPaymentReturn(
  app: FastifyInstance,
  { orders, gateway }: { orders: MiniappPaymentOrderRepository; gateway: EpayPaymentGateway }
) {
  // Android 侧载 APK 支付回跳页：尝试同步对账（失败不阻塞），随后唤回应用回到原页面。
  app.get('/api/payment/return/android', async (request, reply) => {
    const log = requestLogger(request.log, 'payment');
    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"
    );
    const query = request.query as {
      order_id?: unknown;
      out_trade_no?: unknown;
      external?: unknown;
    };
    const candidate = query.order_id ?? query.out_trade_no;
    const safeOrderId =
      typeof candidate === 'string' && isSafePaymentOrderId(candidate) ? candidate : null;
    let paid = false;
    if (safeOrderId && gateway.configured) {
      try {
        let order = await orders.findById(safeOrderId);
        if (order) {
          if (await reconcileWithGateway(order, gateway, orders, log, 'query', orders)) {
            order = (await orders.findById(safeOrderId)) ?? order;
          }
          paid = order.status === 'completed';
        }
      } catch (error) {
        log.sys.error(
          { event: 'payment.return.android.query_failed', orderId: safeOrderId, err: error },
          'Android 回跳查单失败'
        );
      }
    }
    const userAgent =
      typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : '';
    const wallet = walletBrowser(userAgent);
    const isExternal = query.external === '1';
    const outcome = safeOrderId ? 'succeeded' : 'rejected';
    log.biz[safeOrderId ? 'info' : 'warn'](
      { event: 'payment.return.android', outcome, orderId: safeOrderId },
      'Android 支付回跳页访问'
    );
    const targets = androidReturnTargets(safeOrderId);
    if (wallet && !isExternal) {
      const baseReturnUrl =
        getAndroidPaymentConfig()?.returnUrl ||
        deriveAndroidReturnUrlFromNotify(config.payment.notifyUrl);
      const externalUrl =
        (baseReturnUrl ? externalPaymentReturnUrl(baseReturnUrl, safeOrderId) : null) ??
        targets.deepLink;
      return reply
        .type('text/html; charset=utf-8')
        .send(renderAndroidWalletHandoffPage({ externalUrl, wallet, paid }));
    }
    return reply
      .type('text/html; charset=utf-8')
      .send(renderAndroidReturnPage({ ...targets, paid }));
  });
}

function isSafePaymentOrderId(value: string | undefined): value is string {
  return Boolean(value && value.length <= 200 && /^[A-Za-z0-9_-]+$/.test(value));
}

let telegramBotUsernamePromise: Promise<string | null> | null = null;

export function resetTelegramReturnBotCache(): void {
  telegramBotUsernamePromise = null;
}

export function resolveTelegramBotUsername(): Promise<string | null> {
  if (!config.telegramBotToken) return Promise.resolve(null);
  telegramBotUsernamePromise ??= fetch(
    `https://api.telegram.org/bot${config.telegramBotToken}/getMe`,
    { signal: AbortSignal.timeout(5_000) }
  )
    .then(
      (response) =>
        response.json() as Promise<{
          ok?: boolean;
          result?: { username?: string };
        }>
    )
    .then((data) => {
      const username = data.ok ? data.result?.username?.replace(/^@/, '') : null;
      const valid = username && /^[A-Za-z0-9_]{5,32}$/.test(username) ? username : null;
      if (!valid) telegramBotUsernamePromise = null;
      return valid;
    })
    .catch(() => {
      telegramBotUsernamePromise = null;
      return null;
    });
  return telegramBotUsernamePromise;
}

export function resolveMiniappShortName(): string {
  const value = config.telegramMiniappShortName.replace(/^\/+|\/+$/g, '');
  return /^[A-Za-z0-9_]{1,64}$/.test(value) ? value : 'app';
}

/**
 * 为桥接页派生安全回跳上下文：
 * - Web 端回到白名单 webOrigin 对应订单页；
 * - TG 端在外部系统浏览器中优先直出 tg://resolve?domain=...（避免把用户带去 t.me 网页卡死），
 *   仅在 Bot username 解析失败时退回 /api/payment/return?external=1。
 */
export async function buildBridgeReturnContext(
  payload: PaymentBridgePayload,
  token: string
): Promise<BridgeReturnContext> {
  const statusUrl = `/api/payment/bridge/status?t=${encodeURIComponent(token)}`;
  if (payload.returnSurface === 'android') {
    const androidCfg = getAndroidPaymentConfig();
    const fallbackBase =
      androidCfg?.returnUrl || deriveAndroidReturnUrlFromNotify(config.payment.notifyUrl);
    const fallbackUrl = fallbackBase
      ? externalPaymentReturnUrl(fallbackBase, payload.orderId)
      : null;
    const targets = androidReturnTargets(payload.orderId, fallbackUrl);
    return {
      statusUrl,
      returnUrl: targets.deepLink,
      androidIntentUrl: targets.intentUrl,
      returnLabel: '返回秘境 App',
      returnSurface: 'android',
    };
  }
  if (payload.returnSurface === 'web') {
    const webAuth = getProductAuthConfig();
    if (webAuth.origins.includes(webAuth.webOrigin)) {
      const returnUrl = new URL(
        `/profile/recharge/${encodeURIComponent(payload.orderId)}?payment=returned`,
        webAuth.webOrigin
      ).toString();
      return { statusUrl, returnUrl, returnLabel: '返回订单页', returnSurface: 'web' };
    }
    return { statusUrl, returnSurface: 'web' };
  }
  const botUsername = await resolveTelegramBotUsername();
  if (botUsername) {
    const { appUrl } = telegramReturnTargets({
      botUsername,
      shortName: resolveMiniappShortName(),
      orderId: payload.orderId,
    });
    return {
      statusUrl,
      returnUrl: appUrl,
      returnLabel: '返回 Telegram',
      returnSurface: 'telegram',
    };
  }
  const tgBase = config.payment.returnUrl || deriveReturnUrlFromNotify(config.payment.notifyUrl);
  const returnUrl = tgBase ? externalPaymentReturnUrl(tgBase, payload.orderId) : null;
  return { statusUrl, returnUrl, returnLabel: '返回 Telegram', returnSurface: 'telegram' };
}

function deriveReturnUrlFromNotify(notifyUrl: string): string {
  try {
    const url = new URL(notifyUrl);
    return url.protocol === 'https:' ? `${url.origin}/api/payment/return` : '';
  } catch {
    return '';
  }
}

function deriveAndroidReturnUrlFromNotify(notifyUrl: string): string {
  const base = deriveReturnUrlFromNotify(notifyUrl);
  return base ? `${base}/android` : '';
}
