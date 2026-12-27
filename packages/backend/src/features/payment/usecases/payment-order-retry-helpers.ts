import type { PaymentType } from '@miniapp/shared';
import {
  CREDITS_GATEWAY_PRODUCT_NAME,
  type PaymentProductSnapshot,
} from '../domain/rechargeRules.js';
import type {
  MiniappPaymentOrderRepository,
  MiniappPaymentOrderRow,
} from '../../../infrastructure/repositories/MiniappPaymentOrderRepository.js';
import { CheckoutError } from './checkout-errors.js';
import type { SettlementLogger } from './PaymentSettlement.js';
import {
  recordPaymentOperationEvent,
  type PaymentEventRecorder,
} from './PaymentOperationEvents.js';

const MAX_SUPERSEDE_CHAIN_HOPS = 5;

export function snapshotFromExistingOrder(order: MiniappPaymentOrderRow): PaymentProductSnapshot {
  if (!order.product_id) {
    throw new CheckoutError('PAYMENT_ORDER_NOT_RETRYABLE', '该历史订单不支持续付，请重新下单');
  }
  return {
    product_type: order.product_type,
    product_id: order.product_id,
    amount_cents: order.amount_cents,
    credits_amount: order.credits_amount,
    bonus_credits: order.bonus_credits,
    vip_duration_days: order.vip_duration_days,
    vip_bonus_credits: order.vip_bonus_credits,
    vip_bonus_main_credits: order.vip_bonus_main_credits ?? 0,
    ...(order.product_type === 'vip'
      ? {
          vip_renewal: order.vip_renewal === true,
          vip_free_chat_days: order.vip_free_chat_days ?? null,
        }
      : {}),
    gateway_product_name: order.product_type === 'vip' ? '月卡' : CREDITS_GATEWAY_PRODUCT_NAME,
  };
}

export async function resolveLatestOrderInChain(
  findByIdForUser: MiniappPaymentOrderRepository['findByIdForUser'],
  startOrderId: string,
  userId: string
): Promise<MiniappPaymentOrderRow | null> {
  let current = await findByIdForUser(startOrderId, userId);
  const visited = new Set<string>();
  for (let hop = 0; hop < MAX_SUPERSEDE_CHAIN_HOPS && current; hop += 1) {
    if (current.status !== 'superseded' || !current.superseded_by_order_id) return current;
    if (visited.has(current.id)) return current;
    visited.add(current.id);
    const next = await findByIdForUser(current.superseded_by_order_id, userId);
    if (!next) return current;
    current = next;
  }
  return current;
}

export async function markOrderSuperseded(input: {
  supersedeOrder?: MiniappPaymentOrderRepository['supersedeOrder'];
  oldOrder: MiniappPaymentOrderRow;
  newOrderId: string;
  newPaymentType: PaymentType;
  events?: PaymentEventRecorder;
  log: SettlementLogger;
}): Promise<void> {
  const { supersedeOrder, oldOrder, newOrderId, newPaymentType, events, log } = input;
  if (!supersedeOrder) return;
  let superseded = false;
  try {
    superseded = await supersedeOrder(oldOrder.id, newOrderId);
  } catch (error) {
    log.sys.warn(
      {
        event: 'payment.order.supersede_failed',
        orderId: oldOrder.id,
        supersededByOrderId: newOrderId,
        err: error,
      },
      '标记旧支付订单为已替代失败'
    );
    return;
  }
  if (!superseded) {
    log.sys.warn(
      {
        event: 'payment.order.supersede_race',
        orderId: oldOrder.id,
        supersededByOrderId: newOrderId,
        userId: oldOrder.user_id,
      },
      '旧支付订单在续付期间状态已变化，跳过替代标记'
    );
    return;
  }
  log.biz.info(
    {
      event: 'payment.order.superseded',
      orderId: oldOrder.id,
      supersededByOrderId: newOrderId,
      userId: oldOrder.user_id,
      previousPaymentType: oldOrder.payment_type,
      newPaymentType,
    },
    '续付已刷新上游单号并替代旧订单'
  );
  recordPaymentOperationEvent(events, log, {
    event_key: `order_superseded:${oldOrder.id}:${newOrderId}`,
    order_id: oldOrder.id,
    user_id: oldOrder.user_id,
    event_kind: 'order_superseded',
    stage: 'order',
    outcome: 'succeeded',
    source: 'backend',
    trigger: 'retry_order',
    occurred_at: new Date().toISOString(),
    metadata: {
      superseded_by_order_id: newOrderId,
      previous_payment_type: oldOrder.payment_type,
      new_payment_type: newPaymentType,
    },
  });
}
