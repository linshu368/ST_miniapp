import { epayAmountCents, isEpayOrderId } from '../../../infrastructure/payment/epay-protocol.js';
import { currentContext } from '../../../platform/observability/context.js';
import { observation } from '../../../platform/observability/runtime.js';
import {
  lookupPaymentOrderMeta,
  observePaymentStage,
  type PaymentTelemetrySurface,
} from '../../../lib/payment-telemetry.js';
/**
 * backend / features / payment / usecases / PaymentSettlement.ts
 *
 * 支付入账的唯一出口。所有可信确认都走这里：
 *   - Webhook        routes/payment.ts  GET /api/payment/notify/ttzf（验签）
 *   - 前端轮询/回跳  routes/payment.ts  GET /api/payment/orders/:id、GET /api/payment/return（主动查单）
 *   - 对账任务       features/payment/usecases/PaymentReconciliation.ts（有限并发查单）
 *
 * Webhook 不保证送达，所以到账不能只挂在通知上；但多入口就必须共用一条幂等路径，
 * 否则会出现重复加星尘。回跳 URL 参数不签名，永远不直接作为入账依据。
 */

import type { PaymentOrderStatus, PaymentSettlementSource } from '@miniapp/shared';
import type { RequestLogger } from '../../../lib/logger.js';
import { checkInviteFirstPaidReward } from '../../growth/invite-rewards.js';
import { insertUserNotification } from '../../../lib/notifications.js';
import type {
  MiniappPaymentOrderRepository,
  MiniappPaymentOrderRow,
} from '../../../infrastructure/repositories/MiniappPaymentOrderRepository.js';
import type {
  PaymentGateway,
  PaymentQueryTarget,
} from '../../../infrastructure/payment/PaymentGateway.js';
import { paymentSuccessNotice } from '../domain/paymentNotice.js';
import {
  recordPaymentOperationEvent,
  type PaymentEventRecorder,
} from './PaymentOperationEvents.js';

/** 同时接受 requestLogger()（带 reqId，路由用）和 createLogger()（脚本用）。 */
export type SettlementLogger = Pick<RequestLogger, 'biz' | 'sys'>;

export type SettlementSource = PaymentSettlementSource;

export type SettlementOutcome = 'completed' | 'order_not_found' | 'amount_mismatch' | 'failed';

type SettlementOrders = Pick<
  MiniappPaymentOrderRepository,
  'findById' | 'complete' | 'reopenExpired' | 'attachProviderTransaction'
>;

/** credits 历史行在回填前仍认 credits_added；VIP 只认 fulfillment_applied。 */
export function isOrderFulfilled(
  order: Pick<MiniappPaymentOrderRow, 'product_type' | 'credits_added' | 'fulfillment_applied'>
): boolean {
  if (order.fulfillment_applied) return true;
  return order.product_type !== 'vip' && order.credits_added;
}

/**
 * 已确认支付成功的订单入账。
 * 谁先确认由谁入账。重复履约由数据库订单锁和 fulfillment_applied 兜住。
 * 邀请是否算首次现金支付由数据库判定：已履约订单认 fulfillment_applied，
 * credits 历史行在回填前仍认 credits_added。同一订单重放由邀请日志去重。
 */
export async function settlePaidOrder(
  ...args: Parameters<typeof settlePaidOrderObserved>
): Promise<SettlementOutcome> {
  return observation.observe(
    'payment.settlement',
    () => settlePaidOrderObserved(...args),
    (result) => ({
      outcome:
        result === 'completed' ? 'succeeded' : result === 'order_not_found' ? 'rejected' : 'failed',
      outcome_known: result !== 'failed',
      error_code: result === 'completed' ? undefined : `PAYMENT_${result.toUpperCase()}`,
    })
  );
}

async function settlePaidOrderObserved(
  input: {
    orderId: string;
    paidAmount: string | undefined;
    providerTransactionId: string | null;
  },
  orders: SettlementOrders,
  log: SettlementLogger,
  source: SettlementSource,
  events?: PaymentEventRecorder
): Promise<SettlementOutcome> {
  const { orderId } = input;
  const order = await orders.findById(orderId);
  if (!order) {
    log.sys.warn({ event: 'payment.settle.order_not_found', orderId, source }, '支付订单不存在');
    recordPaymentOperationEvent(
      events,
      log,
      settlementEvent(input, source, null, 'failed', 'order_not_found')
    );
    return 'order_not_found';
  }

  const paidAmountCents = parseAmountCents(input.paidAmount);
  if (paidAmountCents !== order.amount_cents) {
    log.sys.warn(
      {
        event: 'payment.settle.amount_mismatch',
        orderId,
        source,
        expected: order.amount_cents,
        actual: paidAmountCents,
      },
      '支付金额与订单金额不匹配'
    );
    recordPaymentOperationEvent(
      events,
      log,
      settlementEvent(input, source, order, 'failed', 'amount_mismatch')
    );
    return 'amount_mismatch';
  }

  if (
    isEpayOrderId(order.id) &&
    !(await bindProviderReference(order, input.providerTransactionId, orders))
  ) {
    recordPaymentOperationEvent(
      events,
      log,
      settlementEvent(input, source, order, 'failed', 'provider_ref_mismatch')
    );
    return 'failed';
  }

  await prepareLateOrderForSettlement(order, orders, log, source);

  const started = Date.now();
  try {
    const completed = await orders.complete(order.id, input.providerTransactionId, source);
    await notifyPaymentCompletion(order, log);

    // 裂变「被邀请人首次付费」奖励。挂在这里而不是各入口，是因为四条入账路径都收敛到本函数。
    // 不按 order.status 跳过重放：判定 RPC 自带幂等，重放反而给上一次失败的判定一次重试机会。
    await checkInviteFirstPaidReward({ userId: order.user_id, orderId: order.id }, log);

    log.biz.info(
      {
        event: 'payment.settle.completed',
        orderId: order.id,
        userId: order.user_id,
        source,
        productType: order.product_type,
        planId: order.product_id,
        amountCents: order.amount_cents,
        fulfillmentApplied: completed.fulfillment_applied,
        vipValidUntilBefore: order.vip_valid_until,
        vipValidUntilAfter: completed.vip_valid_until,
        durationMs: Date.now() - started,
      },
      '支付订单完成'
    );
    recordPaymentOperationEvent(
      events,
      log,
      settlementEvent(input, source, order, 'succeeded', null)
    );
    if (order.status !== 'completed') observeOrderPaidE2e(order);
    return 'completed';
  } catch (error) {
    log.sys.error(
      { event: 'payment.settle.failed', err: error, orderId: order.id, source },
      '支付订单完成处理失败'
    );
    recordPaymentOperationEvent(
      events,
      log,
      settlementEvent(input, source, order, 'failed', 'settlement_failed')
    );
    return 'failed';
  }
}

/** 同一订单的查单最小间隔。前端每 2 秒轮询一次订单详情，不节流会把查单打成 2 秒一发。 */
const QUERY_MIN_INTERVAL_MS = 5_000;
const lastQueryAt = new Map<string, number>();

/**
 * 对未到账的订单主动查一次厂商单据，确认已支付就入账。
 * 返回是否发生了状态变化，调用方据此决定要不要重读订单。
 */
export async function reconcileWithGateway(
  order: PaymentQueryTarget & { status: PaymentOrderStatus },
  gateway: Pick<PaymentGateway, 'queryOrder'>,
  orders: SettlementOrders,
  log: SettlementLogger,
  source: SettlementSource = 'query',
  events?: PaymentEventRecorder,
  options?: { force?: boolean }
): Promise<boolean> {
  const settleable =
    order.status === 'creating' ||
    order.status === 'pending' ||
    order.status === 'expired' ||
    order.status === 'superseded';
  if (!settleable) {
    recordPaymentOperationEvent(events, log, queryEvent(order, source, 'skipped', null));
    return false;
  }
  // 新订单没有平台交易号时，仍能按商户订单号找回；旧供应商订单不进入新查单链。
  if (!isEpayOrderId(order.id)) return false;

  const now = Date.now();
  const previous = lastQueryAt.get(order.id);
  if (!options?.force && previous !== undefined && now - previous < QUERY_MIN_INTERVAL_MS) {
    recordPaymentOperationEvent(events, log, queryEvent(order, source, 'skipped', 'rate_limited'));
    return false;
  }
  if (lastQueryAt.size > 1_000) {
    for (const [key, at] of lastQueryAt) {
      if (now - at > 60 * 60 * 1000) lastQueryAt.delete(key);
    }
  }
  lastQueryAt.set(order.id, now);

  const startedAt = Date.now();
  const result = await gateway.queryOrder(order);
  if (!result.success) {
    log.sys.warn(
      {
        event: 'payment.query.failed',
        orderId: order.id,
        source,
        errorClass: result.errorClass,
        providerCode: result.providerCode,
      },
      '主动查单失败'
    );
    recordPaymentOperationEvent(events, log, {
      ...queryEvent(order, source, 'failed', result.errorClass ?? 'gateway_failed'),
      duration_ms: Date.now() - startedAt,
    });
    return false;
  }
  if (!result.paid) {
    recordPaymentOperationEvent(events, log, {
      ...queryEvent(order, source, 'unpaid', null),
      duration_ms: Date.now() - startedAt,
    });
    return false;
  }

  log.biz.info(
    { event: 'payment.query.paid', orderId: order.id, source },
    '主动查单发现订单已支付'
  );
  recordPaymentOperationEvent(events, log, {
    ...queryEvent(order, source, 'paid', null),
    duration_ms: Date.now() - startedAt,
  });
  const settlement = await settlePaidOrder(
    {
      orderId: order.id,
      paidAmount: result.amount,
      providerTransactionId: result.tradeNo ?? null,
    },
    orders,
    log,
    source,
    events
  );
  return settlement === 'completed';
}

function queryEvent(
  order: { id: string },
  source: SettlementSource,
  outcome: 'failed' | 'unpaid' | 'paid' | 'skipped',
  errorClass: string | null
) {
  const trigger = source === 'cron' ? 'expiry_reconcile' : 'user_poll';
  return {
    event_key: `payment_query:${source}:${outcome}:${order.id}:${Date.now()}`,
    order_id: order.id,
    user_id: null,
    event_kind: 'payment_query' as const,
    stage: 'query' as const,
    outcome,
    source: 'gateway' as const,
    trigger: trigger as 'expiry_reconcile' | 'user_poll',
    error_class: errorClass,
    occurred_at: new Date().toISOString(),
  };
}

function settlementEvent(
  input: { orderId: string; providerTransactionId: string | null },
  source: SettlementSource,
  order: MiniappPaymentOrderRow | null,
  outcome: 'succeeded' | 'failed',
  errorClass: string | null
) {
  return {
    event_key: `settlement:${source}:${outcome}:${input.orderId}:${input.providerTransactionId ?? 'none'}`,
    order_id: input.orderId,
    user_id: order?.user_id ?? null,
    event_kind: 'settlement' as const,
    stage: 'settlement' as const,
    outcome,
    source: 'backend' as const,
    trigger: 'settlement' as const,
    error_class: errorClass,
    occurred_at: new Date().toISOString(),
  };
}

/** 平台金额是「元」字符串（可能是 "1" 或 "1.00"），本地订单是「分」整数。非法格式返回 NaN，让金额校验必然失败。 */
export function parseAmountCents(amount: string | undefined): number {
  return epayAmountCents(amount);
}

async function prepareLateOrderForSettlement(
  order: MiniappPaymentOrderRow,
  orders: SettlementOrders,
  log: SettlementLogger,
  source: SettlementSource
): Promise<void> {
  if (isOrderFulfilled(order)) return;
  // 确认迟于过期任务时订单已是 expired，但钱是真收了：先放回 pending 再履约。
  if (order.status === 'expired') {
    await orders.reopenExpired(order.id);
    log.sys.warn(
      { event: 'payment.settle.expired_order_reopened', orderId: order.id, source },
      '已超时订单确认支付成功，恢复入账'
    );
    return;
  }
  // 已被续付替代的旧单仍可能被用户在钱包历史账单里手动付款：绝不吞钱，由 complete_payment_order 直接履约，
  // 同时打高优错误日志提醒人工核查是否与新单发生双付。
  if (order.status === 'superseded') {
    log.sys.error(
      {
        event: 'payment.settle.superseded_order_paid',
        orderId: order.id,
        supersededByOrderId: order.superseded_by_order_id ?? null,
        source,
        amountCents: order.amount_cents,
      },
      '已被替代的旧支付订单收到确认付款，已恢复入账，请核查是否重复支付'
    );
  }
}

async function bindProviderReference(
  order: MiniappPaymentOrderRow,
  transactionId: string | null,
  orders: SettlementOrders
): Promise<boolean> {
  if (!transactionId) return false;
  if (order.provider_transaction_id) return order.provider_transaction_id === transactionId;
  return orders.attachProviderTransaction(order.id, transactionId);
}

function observeOrderPaidE2e(order: MiniappPaymentOrderRow): void {
  const createdMs = Date.parse(order.created_at);
  const meta = lookupPaymentOrderMeta(order.id);
  const ctxSurface = currentContext()?.business?.client_surface;
  const surface: PaymentTelemetrySurface =
    meta?.surface ??
    order.client_surface ??
    (ctxSurface === 'telegram' || ctxSurface === 'web' || ctxSurface === 'android'
      ? ctxSurface
      : 'unknown');
  observePaymentStage({
    stage: 'e2e_to_paid',
    paymentType: order.payment_type,
    surface,
    os: meta?.os ?? 'unknown',
    productType: order.product_type,
    outcome: 'succeeded',
    durationMs: Number.isFinite(createdMs) ? Math.max(0, Date.now() - createdMs) : undefined,
    orderId: order.id,
  });
}

async function notifyPaymentCompletion(
  order: MiniappPaymentOrderRow,
  log: SettlementLogger
): Promise<void> {
  if (order.status !== 'completed') {
    try {
      const notice = paymentSuccessNotice(order);
      await insertUserNotification({
        userId: order.user_id,
        category: 'system',
        title: notice.title,
        body: notice.body,
      });
    } catch (notificationError) {
      log.sys.error(
        { event: 'payment.notification.failed', orderId: order.id, err: notificationError },
        '支付完成消息写入失败'
      );
    }
  }
}
