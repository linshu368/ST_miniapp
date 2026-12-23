import {
  PaymentClientTelemetryRequestSchema,
  PaymentTypeSchema,
  type CreatePaymentOrderData,
  type GetPaymentPlansData,
  type GetWalletBalanceData,
  type PaymentOrder,
  type PaymentProductType,
  type PaymentType,
  type VipStatus,
} from '@miniapp/shared';

export const PREVIEW_EXPIRED_PAYMENT_ORDER_ID = `EP${'e'.repeat(30)}`;
export const PREVIEW_ANDROID_RETURN_ORDER_ID = 'ord_preview_20261209';

export interface PreviewPaymentTelemetryEntry {
  t: string;
  stage: string;
  duration_ms: number;
  outcome: string;
  launch_mode?: string;
}

export class PaymentFlowFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

interface StoredPreviewOrder {
  order: PaymentOrder;
  polls: number;
}

/**
 * 支付下单 → 桥接跳转 → 回跳轮询到账 → 过期重试与遥测校验的本地虚构状态机。
 * 仅在 `recharge-checkout` 场景（以及 Android 预设回跳单号）启用，不影响原有 `recharge` 失败测试。
 */
export function createPaymentFlowFixture() {
  const orders = new Map<string, StoredPreviewOrder>();
  const telemetry: PreviewPaymentTelemetryEntry[] = [];
  const seenTelemetry = new Set<string>();
  let seq = 0;
  // `recharge-retry` 关闭自动到账，让订单停在 pending，验收"没付成功"的引导与继续支付。
  let autoComplete = true;

  function makeExpiredOrder(): PaymentOrder {
    const createdAt = new Date(Date.now() - 20 * 60 * 1_000).toISOString();
    const expiresAt = new Date(Date.now() - 5 * 60 * 1_000).toISOString();
    return {
      id: PREVIEW_EXPIRED_PAYMENT_ORDER_ID,
      status: 'expired',
      payment_type: 'alipay',
      amount_cents: 3000,
      credits_amount: 18000,
      bonus_credits: 3600,
      created_at: createdAt,
      expires_at: expiresAt,
      paid_at: null,
      provider_transaction_id: null,
      settled_by: null,
      product_type: 'credits',
      product_id: 'preview-credits-30',
      fulfillment_applied: false,
      vip_duration_days: null,
      vip_bonus_credits: null,
      vip_bonus_main_credits: 0,
      vip_valid_until: null,
    };
  }

  function makeAndroidReturnOrder(): PaymentOrder {
    const now = Date.now();
    return {
      id: PREVIEW_ANDROID_RETURN_ORDER_ID,
      status: 'pending',
      payment_type: 'alipay',
      amount_cents: 3000,
      credits_amount: 18000,
      bonus_credits: 3600,
      created_at: new Date(now - 5_000).toISOString(),
      expires_at: new Date(now + 15 * 60 * 1_000).toISOString(),
      paid_at: null,
      provider_transaction_id: null,
      settled_by: null,
      product_type: 'credits',
      product_id: 'preview-credits-30',
      fulfillment_applied: false,
      vip_duration_days: null,
      vip_bonus_credits: null,
      vip_bonus_main_credits: 0,
      vip_valid_until: null,
    };
  }

  return {
    reset(options: { autoComplete?: boolean } = {}) {
      autoComplete = options.autoComplete ?? true;
      orders.clear();
      telemetry.length = 0;
      seenTelemetry.clear();
      seq = 0;
      orders.set(PREVIEW_EXPIRED_PAYMENT_ORDER_ID, { order: makeExpiredOrder(), polls: 0 });
      orders.set(PREVIEW_ANDROID_RETURN_ORDER_ID, { order: makeAndroidReturnOrder(), polls: 0 });
    },

    listOrders(): PaymentOrder[] {
      return [...orders.values()]
        .filter((entry) => entry.order.id !== PREVIEW_ANDROID_RETURN_ORDER_ID)
        .map((entry) => entry.order);
    },

    state() {
      return {
        orders: [...orders.values()].map((entry) => ({
          id: entry.order.id,
          status: entry.order.status,
          payment_type: entry.order.payment_type,
          product_type: entry.order.product_type ?? 'credits',
          polls: entry.polls,
        })),
        telemetry: [...telemetry],
      };
    },

    createOrder(body: unknown, plans: GetPaymentPlansData): CreatePaymentOrderData {
      const payload = (body && typeof body === 'object' ? body : {}) as {
        plan_id?: unknown;
        payment_type?: unknown;
      };
      const paymentTypeParsed = PaymentTypeSchema.safeParse(payload.payment_type);
      const planId = typeof payload.plan_id === 'string' ? payload.plan_id : '';
      if (!planId || !paymentTypeParsed.success) {
        throw new PaymentFlowFailure(400, 'BAD_REQUEST', 'Invalid payment order request');
      }
      const paymentType: PaymentType = paymentTypeParsed.data;
      const creditPlan = plans.plans.find((p) => p.id === planId);
      const vipPlan = plans.vip_plans?.find((p) => p.id === planId);
      if (!creditPlan && !vipPlan) {
        throw new PaymentFlowFailure(400, 'PAYMENT_CREATE_FAILED', '套餐不存在');
      }

      seq += 1;
      const orderId = `EP${seq.toString(16).padStart(30, '0')}`;
      const now = Date.now();
      const productType: PaymentProductType = vipPlan ? 'vip' : 'credits';
      const order: PaymentOrder = {
        id: orderId,
        status: 'pending',
        payment_type: paymentType,
        amount_cents: vipPlan ? vipPlan.price_cents : creditPlan!.price_cents,
        credits_amount: vipPlan ? 0 : creditPlan!.credits_amount,
        bonus_credits: vipPlan ? 0 : creditPlan!.bonus_credits,
        created_at: new Date(now).toISOString(),
        expires_at: new Date(now + 15 * 60 * 1_000).toISOString(),
        paid_at: null,
        provider_transaction_id: null,
        settled_by: null,
        product_type: productType,
        product_id: planId,
        fulfillment_applied: false,
        vip_duration_days: vipPlan ? vipPlan.duration_days : null,
        vip_bonus_credits: vipPlan ? vipPlan.bonus_credits : null,
        vip_bonus_main_credits: vipPlan ? (vipPlan.bonus_main_credits ?? 0) : 0,
        vip_valid_until: null,
      };
      orders.set(orderId, { order, polls: 0 });
      const token = `t1_preview_${orderId}`;
      return {
        order,
        pay_url: `https://preview-pay.local/api/payment/bridge?t=${token}`,
      };
    },

    getOrder(orderId: string, wallet: GetWalletBalanceData, vip: VipStatus): PaymentOrder | null {
      const entry = orders.get(orderId);
      if (!entry) return null;
      entry.polls += 1;
      // 首次查询展示「正在等待支付」，第二次轮询自动模拟平台确认到账，验证前后端轮询与到账状态联动。
      if (autoComplete && entry.order.status === 'pending' && entry.polls >= 2) {
        const paidAt = new Date().toISOString();
        const vipValidUntil =
          entry.order.product_type === 'vip'
            ? new Date(
                Date.now() + (entry.order.vip_duration_days ?? 31) * 86_400_000
              ).toISOString()
            : null;
        entry.order = {
          ...entry.order,
          status: 'completed',
          paid_at: paidAt,
          provider_transaction_id: `preview_tx_${entry.order.id.slice(-6)}`,
          settled_by: 'query',
          fulfillment_applied: true,
          vip_valid_until: vipValidUntil,
        };
        if (entry.order.product_type === 'vip') {
          vip.active = true;
          vip.remaining_days = entry.order.vip_duration_days ?? 31;
          vip.valid_until = vipValidUntil;
          vip.last_plan_id = 'month';
        } else {
          wallet.main_credits += entry.order.credits_amount;
          wallet.bonus_credits += entry.order.bonus_credits;
          wallet.credits = wallet.main_credits + wallet.bonus_credits;
          wallet.total_credits = wallet.credits;
        }
      }
      return entry.order;
    },

    recordTelemetry(body: unknown): void {
      const parsed = PaymentClientTelemetryRequestSchema.safeParse(body);
      if (!parsed.success) {
        throw new PaymentFlowFailure(400, 'BAD_REQUEST', 'Invalid telemetry payload');
      }
      const key = `${parsed.data.t}:${parsed.data.stage}:${parsed.data.outcome}`;
      if (seenTelemetry.has(key)) return;
      seenTelemetry.add(key);
      telemetry.push(parsed.data);
    },
  };
}
