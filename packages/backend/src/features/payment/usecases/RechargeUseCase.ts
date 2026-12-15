import { EpayPaymentGateway } from '../../../infrastructure/payment/EpayPaymentGateway.js';
import { CheckoutError } from './checkout-errors.js';
import { createEpayOrderId } from '../../../infrastructure/payment/epay-protocol.js';
import { config } from '../../../platform/config.js';
import {
  findPaymentPlan,
  formatAmountCny,
  ORDER_EXPIRE_MS,
  resolvePaymentProduct,
} from '../domain/rechargeRules.js';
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
  CreatePaymentOrderData,
  PaymentOrder,
  PaymentPlan,
  PaymentType,
} from '@miniapp/shared';
import { createLogger } from '../../../lib/logger.js';
import type { SettlementLogger } from './PaymentSettlement.js';
import {
  recordPaymentOperationEvent,
  type PaymentEventRecorder,
} from './PaymentOperationEvents.js';

type RechargeOrders = Pick<
  MiniappPaymentOrderRepository,
  'create' | 'markFailed' | 'attachProviderTransaction' | 'findByIdForUser'
> &
  Partial<Pick<MiniappPaymentOrderRepository, 'acceptGatewayOrder' | 'enqueueReconciliation'>>;

export class RechargeUseCase {
  private readonly events: PaymentEventRecorder | undefined;

  constructor(
    private readonly orders: RechargeOrders = new MiniappPaymentOrderRepository(),
    private readonly gateway: PaymentGateway = new EpayPaymentGateway(),
    events?: PaymentEventRecorder
  ) {
    this.events = events;
  }

  async createOrder(input: {
    userId: string;
    planId: string;
    paymentType: PaymentType;
    clientIp: string;
    log?: SettlementLogger;
    preloadedPlans?: PaymentPlan[];
    preloadedVipStrategy?: VipStrategy;
    resolveExtraPlan?: (planId: string) => Promise<PaymentPlan | undefined>;
  }): Promise<CreatePaymentOrderData> {
    if (!config.payment.enabled) {
      throw new CheckoutError('PAYMENT_DISABLED', '支付功能未开启');
    }

    const strategy = input.preloadedVipStrategy ?? (await readVipStrategy());
    const product = await resolvePaymentProduct(input.planId, {
      vipPurchaseEnabled: strategy.purchaseEnabled,
      plans: strategy.plans,
      findPlan: async (planId) => {
        const matched = input.preloadedPlans
          ? input.preloadedPlans.find((p) => p.id === planId)
          : await findPaymentPlan(planId);
        return matched ?? (await input.resolveExtraPlan?.(planId));
      },
    });
    const now = Date.now();
    const orderStartedAt = now;
    const orderId = createEpayOrderId();
    const row = await this.orders.create({
      id: orderId,
      user_id: input.userId,
      // 先以 creating 预占单号，仅在网关受理成功并回填平台单号后才进入 pending，避免失败建单污染待付口径。
      status: 'creating',
      ...(this.gateway.merchantPid ? { merchant_pid: this.gateway.merchantPid } : {}),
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
    });

    const log = input.log ?? createLogger('payment');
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
