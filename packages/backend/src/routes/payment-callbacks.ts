import type { FastifyInstance } from 'fastify';
import { requestLogger } from '../lib/logger.js';
import { config } from '../platform/config.js';
import { EpayPaymentGateway } from '../infrastructure/payment/EpayPaymentGateway.js';
import type { MiniappPaymentOrderRepository } from '../infrastructure/repositories/MiniappPaymentOrderRepository.js';
import { handleEpayNotification } from '../features/payment/usecases/EpayNotification.js';
import { recordPaymentOperationEvent } from '../features/payment/usecases/PaymentOperationEvents.js';
import { observePaymentReturn } from '../lib/payment-telemetry.js';
import { clientFetch } from '../platform/observability/fetch.js';
import { getAndroidPaymentConfig, getProductAuthConfig } from '../platform/runtime-config.js';
import type { BridgeReturnContext } from './payment-bridge-page.js';
import type { PaymentBridgePayload } from '../infrastructure/payment/payment-checkout-bridge.js';
import {
  androidReturnTargets,
  externalPaymentReturnUrl,
  renderTelegramLaunchPage,
  renderTelegramUnavailablePage,
  renderWalletHandoffPage,
  telegramReturnTargets,
} from './payment-return-page.js';
import {
  RETURN_RECONCILE_WALLET_BUDGET_MS,
  deriveAndroidReturnUrlFromNotify,
  deriveReturnUrlFromNotify,
  isSafePaymentOrderId,
  reconcileWithinBudget,
  registerAndroidPaymentReturn,
  returnPageTelemetry,
  registerWebReturnRoute,
  walletBrowser,
} from './payment-return-helpers.js';

const fetch = clientFetch('payment.callback_forward', 'http');
const TELEGRAM_BOT_USERNAME_TIMEOUT_MS = 2_000;

export function registerPaymentCallbacks(
  app: FastifyInstance,
  deps: {
    orders: MiniappPaymentOrderRepository;
    gateway: EpayPaymentGateway;
  }
) {
  const { orders, gateway } = deps;
  registerAndroidAppLinksRoute(app);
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
  registerTelegramReturnRoute(app, orders, gateway);
}

const ANDROID_APP_PACKAGE = 'com.mijing.app';
const SHA256_FINGERPRINT_RE = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/i;

function parseAndroidAppLinkFingerprints(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[\s,]+/)
    .map((item) => item.trim().toUpperCase())
    .filter((item) => SHA256_FINGERPRINT_RE.test(item));
}

/** Android App Links 数字资产声明：让支持 autoVerify 的设备直接把 /api/payment/return/android 拉回秘境 App。 */
function registerAndroidAppLinksRoute(app: FastifyInstance): void {
  app.get('/.well-known/assetlinks.json', async (_request, reply) => {
    const fingerprints = parseAndroidAppLinkFingerprints(
      process.env.ANDROID_APP_LINKS_SHA256_CERT_FINGERPRINTS
    );
    if (fingerprints.length === 0) {
      reply.header('Cache-Control', 'no-store');
      return reply.status(404).send([]);
    }
    reply.header('Cache-Control', 'public, max-age=3600');
    return reply.type('application/json; charset=utf-8').send([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: ANDROID_APP_PACKAGE,
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ]);
  });
}

function registerTelegramReturnRoute(
  app: FastifyInstance,
  orders: MiniappPaymentOrderRepository,
  gateway: EpayPaymentGateway
) {
  app.get('/api/payment/return', async (request, reply) => {
    const startedAt = Date.now();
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

    const userAgent =
      typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : '';
    const wallet = walletBrowser(userAgent);
    // 并行拉取 Bot username 与有界对账（1.5s 预算），避免回跳首屏被串联阻塞。
    const [reconciled, botUsername] = await Promise.all([
      reconcileWithinBudget(
        orderId,
        orders,
        gateway,
        log,
        RETURN_RECONCILE_WALLET_BUDGET_MS,
        'payment.return.query_failed',
        '回跳查单失败'
      ),
      resolveTelegramBotUsername(),
    ]);
    const paid = reconciled.paid;
    const durationMs = Date.now() - startedAt;
    observePaymentReturn({
      surface: 'telegram',
      userAgent,
      orderId,
      order: reconciled.order,
      timedOut: reconciled.timedOut,
      durationMs,
    });
    log.biz.info(
      {
        event: 'payment.return.served',
        surface: 'telegram',
        orderId,
        wallet: wallet ?? 'browser',
        paid,
        reconcileTimedOut: reconciled.timedOut,
        durationMs,
      },
      'Telegram 支付回跳页访问'
    );

    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');
    const telemetry = returnPageTelemetry({
      orderId,
      order: reconciled.order,
      surface: 'telegram',
      launchMode: wallet ? 'wallet_handoff' : 'return_tg',
    });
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
          telemetry,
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
          telemetry,
        })
      );
    }
    // 网页版没有 Telegram 登录态，回跳不能把它打开。
    return reply.type('text/html; charset=utf-8').send(renderTelegramUnavailablePage());
  });
}

let telegramBotUsernamePromise: Promise<string | null> | null = null;

export function resetTelegramReturnBotCache(): void {
  telegramBotUsernamePromise = null;
}

export function resolveTelegramBotUsername(): Promise<string | null> {
  if (!config.telegramBotToken) return Promise.resolve(null);
  telegramBotUsernamePromise ??= fetch(
    `https://api.telegram.org/bot${config.telegramBotToken}/getMe`,
    { signal: AbortSignal.timeout(TELEGRAM_BOT_USERNAME_TIMEOUT_MS) }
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
