import { EpayPaymentGateway } from '../../../infrastructure/payment/EpayPaymentGateway.js';
import { CheckoutError } from './checkout-errors.js';
import { createEpayOrderId } from '../../../infrastructure/payment/epay-protocol.js';
import { config } from '../../../platform/config.js';
import {
  applyVipRenewalTerms,
  findPaymentPlan,
  formatAmountCny,
  ORDER_EXPIRE_MS,
  resolvePaymentProduct,
  type PaymentProductSnapshot,
  type VipRenewalTerms,
} from '../domain/rechargeRules.js';
import {
  markOrderSuperseded,
  resolveLatestOrderInChain,
  snapshotFromExistingOrder,
} from './payment-order-retry-helpers.js';
import { readVipRenewalTermsForOrder } from '../../vip/renewal-order.js';
import { readVipStrategy, type VipStrategy } from '../../../platform/vip-strategy.js';
import {
  type PaymentGateway,
  type PaymentGatewayErrorClass,
} from '../../../infrastructure/payment/PaymentGateway.js';
import {
  MiniappPaymentOrderRepository,
  toPaymentOrder,
  type MiniappPaymentOrderRow,
} from '../../../infrastructure/repositories/MiniappPaymentOrderRepository.js';
import type {
  ClientSurface,
  CreatePaymentOrderData,
  PaymentOrder,
  PaymentPlan,
  PaymentType,
  RetryPaymentOrderData,
} from '@miniapp/shared';
import { createLogger } from '../../../lib/logger.js';
import { reconcileWithGateway, type SettlementLogger } from './PaymentSettlement.js';
import {
  recordPaymentOperationEvent,
  type PaymentEventRecorder,
} from './PaymentOperationEvents.js';

type RechargeOrders = Pick<
  MiniappPaymentOrderRepository,
  'create' | 'markFailed' | 'attachProviderTransaction' | 'findByIdForUser'
> &
  Partial<
    Pick<
      MiniappPaymentOrderRepository,
      | 'acceptGatewayOrder'
      | 'enqueueReconciliation'
      | 'supersedeOrder'
      | 'findById'
      | 'complete'
      | 'reopenExpired'
    >
  >;

/** 读会员到期与续费配置，窗口内返回续费条款；读失败抛出（不能把续费价降级成原价） */
export type VipRenewalTermsReader = (
  userId: string,
  nowMs: number
) => Promise<VipRenewalTerms | null>;

interface CreateOrderInput {
  userId: string;
  planId: string;
  paymentType: PaymentType;
  clientIp: string;
  clientSurface?: ClientSurface;
  log?: SettlementLogger;
  preloadedPlans?: PaymentPlan[];
  preloadedVipStrategy?: VipStrategy;
  resolveExtraPlan?: (planId: string) => Promise<PaymentPlan | undefined>;
}

interface RetryOrderInput {
  orderId: string;
  userId: string;
  paymentType?: PaymentType;
  clientIp: string;
  clientSurface?: ClientSurface;
  log?: SettlementLogger;
  /** 可选渠道可用性守卫：解析出最终渠道（含继承旧单渠道）后、调上游前校验。 */
  assertChannelEnabled?: (paymentType: PaymentType) => void;
}

function logVipPricing(
  log: SettlementLogger,
  row: MiniappPaymentOrderRow,
  product: PaymentProductSnapshot
): void {
  log.biz.info(
    {
      event: 'vip.renewal.order_priced',
      orderId: row.id,
      userId: row.user_id,
      vipRenewal: product.vip_renewal === true,
      amountCents: product.amount_cents,
      freeChatDays: product.vip_free_chat_days ?? null,
    },
    'VIP 订单定价'
  );
}

export class RechargeUseCase {
  private readonly events: PaymentEventRecorder | undefined;

  constructor(
    private readonly orders: RechargeOrders = new MiniappPaymentOrderRepository(),
    private readonly gateway: PaymentGateway = new EpayPaymentGateway(),
    events?: PaymentEventRecorder,
    private readonly readRenewalTerms: VipRenewalTermsReader = readVipRenewalTermsForOrder
  ) {
    this.events = events;
  }

  /** 服务端定价：套餐快照；VIP 在临期续费窗口内换成续费价（读失败直接抛出，不按原价建单）。 */
  private async priceProduct(
    input: CreateOrderInput,
    now: number
  ): Promise<PaymentProductSnapshot> {
    const strategy = input.preloadedVipStrategy ?? (await readVipStrategy());
    const baseProduct = await resolvePaymentProduct(input.planId, {
      vipPurchaseEnabled: strategy.purchaseEnabled,
      plans: strategy.plans,
      findPlan: async (planId) => {
        const matched = input.preloadedPlans
          ? input.preloadedPlans.find((p) => p.id === planId)
          : await findPaymentPlan(planId);
        return matched ?? (await input.resolveExtraPlan?.(planId));
      },
    });
    return baseProduct.product_type === 'vip'
      ? applyVipRenewalTerms(baseProduct, await this.readRenewalTerms(input.userId, now))
      : baseProduct;
  }

  async createOrder(input: CreateOrderInput): Promise<CreatePaymentOrderData> {
    if (!config.payment.enabled) {
      throw new CheckoutError('PAYMENT_DISABLED', '支付功能未开启');
    }

    const now = Date.now();
    const product = await this.priceProduct(input, now);
    return this.createOrderFromSnapshot({
      userId: input.userId,
      paymentType: input.paymentType,
      clientIp: input.clientIp,
      clientSurface: input.clientSurface,
      product,
      now,
      log: input.log,
    });
  }

  /**
   * 续付/换渠道刷新上游单号：
   * 1. 沿 superseded_by_order_id 追踪最新单（防连点/旧标签页重复发起）；
   * 2. 先强制向网关实时查单，已付款直接返回 already_paid=true 避免重复扣款；
   * 3. 继承原单商品与价格快照申请全新上游单号，建单成功后原子将旧单标记为 superseded。
   */
  async retryOrder(input: RetryOrderInput): Promise<RetryPaymentOrderData> {
    if (!config.payment.enabled) {
      throw new CheckoutError('PAYMENT_DISABLED', '支付功能未开启');
    }

    const log = input.log ?? createLogger('payment');
    const target = await resolveLatestOrderInChain(
      this.orders.findByIdForUser.bind(this.orders),
      input.orderId,
      input.userId
    );
    if (!target) {
      throw new CheckoutError('PAYMENT_ORDER_NOT_FOUND', '支付订单不存在');
    }
    if (target.status === 'completed') {
      return { already_paid: true, order: toPaymentOrder(target), pay_url: null };
    }

    // 续付前先强制查一次上游，防止用户已在支付宝/微信扣款但回调尚未送达时重复下单。
    if (this.orders.findById && this.orders.complete && this.orders.reopenExpired) {
      const settled = await reconcileWithGateway(
        target,
        this.gateway,
        {
          findById: this.orders.findById.bind(this.orders),
          complete: this.orders.complete.bind(this.orders),
          reopenExpired: this.orders.reopenExpired.bind(this.orders),
          attachProviderTransaction: this.orders.attachProviderTransaction.bind(this.orders),
        },
        log,
        'query',
        this.events,
        { force: true }
      );
      if (settled) {
        const refreshed = (await this.orders.findByIdForUser(target.id, input.userId)) ?? target;
        if (refreshed.status === 'completed') {
          return { already_paid: true, order: toPaymentOrder(refreshed), pay_url: null };
        }
      }
    }

    const now = Date.now();
    const expiresAtMs = Date.parse(target.expires_at);
    if (target.status !== 'pending' || (Number.isFinite(expiresAtMs) && expiresAtMs <= now)) {
      throw new CheckoutError('PAYMENT_ORDER_NOT_RETRYABLE', '该订单已结束或过期，请重新下单');
    }

    const nextPaymentType = input.paymentType ?? target.payment_type;
    input.assertChannelEnabled?.(nextPaymentType);
    const snapshot = snapshotFromExistingOrder(target);
    const created = await this.createOrderFromSnapshot({
      userId: input.userId,
      paymentType: nextPaymentType,
      clientIp: input.clientIp,
      clientSurface: input.clientSurface ?? target.client_surface ?? undefined,
      product: snapshot,
      now,
      log,
    });

    await markOrderSuperseded({
      supersedeOrder: this.orders.supersedeOrder?.bind(this.orders),
      oldOrder: target,
      newOrderId: created.order.id,
      newPaymentType: nextPaymentType,
      events: this.events,
      log,
    });
    return {
      already_paid: false,
      order: created.order,
      pay_url: created.pay_url,
      superseded_order_id: target.id,
    };
  }

  private async createOrderFromSnapshot(input: {
    userId: string;
    paymentType: PaymentType;
    clientIp: string;
    clientSurface?: ClientSurface;
    product: PaymentProductSnapshot;
    now: number;
    log?: SettlementLogger;
  }): Promise<CreatePaymentOrderData> {
    const { now, product } = input;
    const orderStartedAt = now;
    const orderId = createEpayOrderId();
    const row = await this.orders.create({
      id: orderId,
      user_id: input.userId,
      // 先以 creating 预占单号，仅在网关受理成功并回填平台单号后才进入 pending，避免失败建单污染待付口径。
      status: 'creating',
      ...(this.gateway.merchantPid ? { merchant_pid: this.gateway.merchantPid } : {}),
      ...(input.clientSurface ? { client_surface: input.clientSurface } : {}),
      payment_type: input.paymentType,
      amount_cents: product.amount_cents,
      credits_amount: product.credits_amount,
      bonus_credits: product.bonus_credits,
      expires_at: new Date(now + ORDER_EXPIRE_MS).toISOString(),
      product_type: product.product_type,
      product_id: product.product_id,
      vip_duration_days: product.vip_duration_days,
      vip_bonus_credits: product.vip_bonus_credits,
      vip_bonus_main_credits: product.vip_bonus_main_credits ?? 0,
      ...(product.product_type === 'vip'
        ? {
            vip_renewal: product.vip_renewal === true,
            vip_free_chat_days: product.vip_free_chat_days ?? null,
          }
        : {}),
    });

    const log = input.log ?? createLogger('payment');
    if (product.product_type === 'vip') logVipPricing(log, row, product);
    recordPaymentOperationEvent(this.events, log, {
      event_key: `order_creation:${row.id}`,
      order_id: row.id,
      user_id: row.user_id,
      event_kind: 'order_creation',
      stage: 'order',
      outcome: 'succeeded',
      source: 'backend',
      trigger: 'create_order',
      // 本地预占单耗时（不含上游网关）；网关耗时见 gateway_create。
      duration_ms: Date.now() - orderStartedAt,
      occurred_at: new Date().toISOString(),
    });

    const gatewayStartedAt = Date.now();
    const result = await this.gateway.createPayment({
      orderId,
      type: input.paymentType,
      clientIp: input.clientIp,
      amount: formatAmountCny(product.amount_cents),
      // 收银台商品名由服务端产品快照决定，避免前端改名影响渠道受理或历史订单语义。
      description: product.gateway_product_name,
    });

    if (!result.success || !result.paymentUrl || !result.providerTransactionId) {
      log.sys.warn(
        {
          event: 'payment.gateway.create_failed',
          orderId: row.id,
          errorClass: result.errorClass,
          providerCode: result.providerCode,
          durationMs: Date.now() - gatewayStartedAt,
        },
        '支付平台建单失败'
      );
      await this.failOrder(
        row,
        log,
        gatewayStartedAt,
        result.errorClass ?? 'response_invalid',
        result.outcomeUnknown === true || result.success
      );
      throw CheckoutError.gateway(result.errorClass ?? 'response_invalid');
    }

    // Persist before exposing checkout; unknown persistence outcomes remain recoverable by merchant ID.
    await this.acceptOrThrow(row, result.providerTransactionId, log, gatewayStartedAt);
    recordPaymentOperationEvent(this.events, log, {
      event_key: `gateway_create:${row.id}`,
      order_id: row.id,
      user_id: row.user_id,
      event_kind: 'gateway_create',
      stage: 'gateway',
      outcome: 'succeeded',
      source: 'gateway',
      trigger: 'create_order',
      duration_ms: Date.now() - gatewayStartedAt,
      occurred_at: new Date().toISOString(),
    });

    return {
      order: toPaymentOrder({
        ...row,
        status: 'pending',
        provider_transaction_id: result.providerTransactionId,
      }),
      pay_url: result.paymentUrl,
    };
  }

  private async acceptOrThrow(
    row: MiniappPaymentOrderRow,
    providerTransactionId: string,
    log: SettlementLogger,
    gatewayStartedAt: number
  ): Promise<void> {
    let attached = false;
    try {
      attached = this.orders.acceptGatewayOrder
        ? await this.orders.acceptGatewayOrder(row.id, providerTransactionId)
        : await this.orders.attachProviderTransaction(row.id, providerTransactionId);
    } catch (error) {
      log.sys.error(
        { event: 'payment.provider_ref.persist_failed', orderId: row.id, err: error },
        '记录支付平台单号失败'
      );
    }
    if (!attached) {
      await this.failOrder(row, log, gatewayStartedAt, 'provider_ref_persist_failed', true);
      throw new CheckoutError('PAYMENT_CREATE_UNKNOWN', '支付结果暂未确认，请先查看订单记录');
    }
  }

  async getOrderForUser(orderId: string, userId: string): Promise<PaymentOrder | null> {
    const row = await this.orders.findByIdForUser(orderId, userId);
    return row ? toPaymentOrder(row) : null;
  }

  private async failOrder(
    row: MiniappPaymentOrderRow,
    log: SettlementLogger,
    gatewayStartedAt: number,
    errorClass: PaymentGatewayErrorClass | 'provider_ref_persist_failed',
    outcomeUnknown = false
  ): Promise<void> {
    if (!outcomeUnknown) {
      await this.orders.markFailed(row.id);
    } else if (this.orders.enqueueReconciliation) {
      // 超时/500/写库异常时订单停在 creating，不会触发 pending 自动入队，须显式入队以便 4 小时窗口内查回或自动收口。
      try {
        await this.orders.enqueueReconciliation(row.id);
      } catch (err) {
        log.sys.error(
          { event: 'payment.reconcile.enqueue_failed', orderId: row.id, err },
          '未知建单结果加入对账队列失败'
        );
      }
    }
    recordPaymentOperationEvent(this.events, log, {
      event_key: `gateway_create:${row.id}`,
      order_id: row.id,
      user_id: row.user_id,
      event_kind: 'gateway_create',
      stage: 'gateway',
      outcome: 'failed',
      source: 'gateway',
      trigger: 'create_order',
      error_class: errorClass,
      duration_ms: Date.now() - gatewayStartedAt,
      occurred_at: new Date().toISOString(),
    });
  }
}
