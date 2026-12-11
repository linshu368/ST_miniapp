import type { FastifyInstance } from 'fastify';
import { requestLogger } from '../lib/logger.js';
import { config } from '../platform/config.js';
import { EpayPaymentGateway } from '../infrastructure/payment/EpayPaymentGateway.js';
import type { MiniappPaymentOrderRepository } from '../infrastructure/repositories/MiniappPaymentOrderRepository.js';
import { reconcileWithGateway } from '../features/payment/usecases/PaymentSettlement.js';
import { handleEpayNotification } from '../features/payment/usecases/EpayNotification.js';
import { recordPaymentOperationEvent } from '../features/payment/usecases/PaymentOperationEvents.js';
import { clientFetch } from '../platform/observability/fetch.js';
import { getProductAuthConfig } from '../platform/runtime-config.js';

const fetch = clientFetch('payment.callback_forward', 'http');

export function registerPaymentCallbacks(
  app: FastifyInstance,
  deps: {
    orders: MiniappPaymentOrderRepository;
    gateway: EpayPaymentGateway;
  }
) {
  const { orders, gateway } = deps;
  // @frontend-ready: true — return only restores the owned order page; it never settles an order.
  app.get('/api/payment/return/web', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');
    const config = getProductAuthConfig();
    if (!config.origins.includes(config.webOrigin))
      return reply.status(503).type('text/plain').send('Web return unavailable');
    const query = request.query as { order_id?: unknown; out_trade_no?: unknown };
    const candidate = query.order_id ?? query.out_trade_no;
    const path =
      typeof candidate === 'string' && isSafePaymentOrderId(candidate)
        ? `/profile/recharge/${encodeURIComponent(candidate)}?payment=returned`
        : '/profile/orders?payment=returned';
    return reply.code(303).redirect(new URL(path, config.webOrigin).toString());
  });
  // @frontend-ready: true — Android 侧载 APK 支付回跳页，仅唤回应用到订单页，不在此处结算订单。
  app.get('/api/payment/return/android', async (request, reply) => {
    const log = requestLogger(request.log, 'payment');
    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"
    );
    const query = request.query as { order_id?: unknown; out_trade_no?: unknown };
    const candidate = query.order_id ?? query.out_trade_no;
    const safeOrderId =
      typeof candidate === 'string' && isSafePaymentOrderId(candidate) ? candidate : null;
    const deepLink = safeOrderId
      ? `mijing://payment-return?order_id=${encodeURIComponent(safeOrderId)}`
      : 'mijing://payment-return';
    const outcome = safeOrderId ? 'succeeded' : 'rejected';
    log.biz[safeOrderId ? 'info' : 'warn'](
      { event: 'payment.return.android', outcome, orderId: safeOrderId },
      'Android 支付回跳页访问'
    );
    return reply.type('text/html; charset=utf-8').send(renderAndroidReturnHtml(deepLink));
  });
  // @frontend-ready: false -- provider GET callback; no user session, verified MD5 and order identity.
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

  // @frontend-ready: true
  app.get('/api/payment/return', async (request, reply) => {
    const log = requestLogger(request.log, 'payment');
    const query = request.query as { order_id?: unknown; out_trade_no?: unknown };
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

    if (orderId && gateway.configured) {
      try {
        const order = await orders.findById(orderId);
        if (order) await reconcileWithGateway(order, gateway, orders, log, 'query', orders);
      } catch (error) {
        // 回跳的首要职责是把用户送回 MiniApp，查单失败不能卡住导航。
        log.sys.error(
          { event: 'payment.return.query_failed', orderId, err: error },
          '回跳查单失败'
        );
      }
    }

    const botUsername = await resolveTelegramBotUsername();

    reply.header('Cache-Control', 'no-store');
    if (botUsername) {
      const startParam = orderId ? `payment_return_${orderId}` : 'payment_return';
      const miniappShortName = resolveMiniappShortName();
      const telegramUrl = new URL(`https://t.me/${botUsername}/${miniappShortName}`);
      telegramUrl.searchParams.set('startapp', startParam);
      return reply.redirect(telegramUrl.toString());
    }

    const fallbackUrl = new URL(
      orderId ? `/profile/recharge/${encodeURIComponent(orderId)}` : '/profile/orders',
      config.frontendUrl
    );
    fallbackUrl.searchParams.set('payment', 'returned');
    return reply.redirect(fallbackUrl.toString());
  });
}

function isSafePaymentOrderId(value: string | undefined): value is string {
  return Boolean(value && value.length <= 200 && /^[A-Za-z0-9_-]+$/.test(value));
}

/** 仅接受已经严格编码的 mijing:// Deep Link，绝不拼接原始用户输入。 */
function renderAndroidReturnHtml(deepLink: string): string {
  const escapedAttr = deepLink.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  const safeJson = JSON.stringify(deepLink);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>正在返回秘境</title>
  <style>
    body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#1d181c;color:#f5eff3;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px}
    .card{max-width:340px;width:100%}
    h1{font-size:18px;margin:0 0 10px;font-weight:600}
    p{font-size:14px;color:#b8aeb5;margin:0 0 24px;line-height:1.5}
    a{display:inline-block;padding:12px 28px;border-radius:999px;background:#e55a8f;color:#fff;text-decoration:none;font-size:15px;font-weight:600}
  </style>
</head>
<body>
  <div class="card">
    <h1>支付已完成，正在返回秘境</h1>
    <p>若未自动跳转，请点击下方按钮手动返回应用查看订单状态。</p>
    <a href="${escapedAttr}">返回秘境</a>
  </div>
  <script>window.location.replace(${safeJson});</script>
</body>
</html>`;
}

let telegramBotUsernamePromise: Promise<string | null> | null = null;

function resolveTelegramBotUsername(): Promise<string | null> {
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
      return username && /^[A-Za-z0-9_]{5,32}$/.test(username) ? username : null;
    })
    .catch(() => null);
  return telegramBotUsernamePromise;
}

function resolveMiniappShortName(): string {
  const value = config.telegramMiniappShortName.replace(/^\/+|\/+$/g, '');
  return /^[A-Za-z0-9_]{1,64}$/.test(value) ? value : 'app';
}
