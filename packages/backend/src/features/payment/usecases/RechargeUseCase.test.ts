import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_VIP_PLANS_CONFIG } from '@miniapp/shared';
import type { MiniappPaymentOrderRow } from '../../../infrastructure/repositories/MiniappPaymentOrderRepository.js';
import { RechargeUseCase } from './RechargeUseCase.js';
import { readVipStrategy, type VipStrategy } from '../../../platform/vip-strategy.js';
import { readVipRenewalTermsForOrder } from '../../vip/renewal-order.js';

vi.mock('../../../platform/config.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../platform/config.js')>();
  return {
    config: {
      ...actual.config,
      payment: { ...actual.config.payment, enabled: true },
    },
  };
});

vi.mock('../domain/rechargeRules.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../domain/rechargeRules.js')>();
  return {
    ...actual,
    findPaymentPlan: vi.fn(async (planId: string) =>
      planId === 'plan-entry'
        ? {
            id: 'plan-entry',
            price_cents: 600,
            original_price_cents: null,
            credits_amount: 600,
            bonus_credits: 0,
            variant: 'entry' as const,
            badge_text: null,
            sub_copy: null,
            highlight_text: null,
          }
        : undefined
    ),
    isVipPurchaseEnabled: vi.fn(async () => false),
  };
});

vi.mock('../../../platform/vip-strategy.js', () => ({
  readVipStrategy: vi.fn(),
}));

// 默认不在续费窗口：原价下单；续费用例里单独换成续费条款或读取失败
vi.mock('../../vip/renewal-order.js', () => ({
  readVipRenewalTermsForOrder: vi.fn(async () => null),
}));

function publishedStrategy(overrides: Partial<VipStrategy> = {}): VipStrategy {
  return {
    purchaseEnabled: false,
    remindersEnabled: false,
    plans: structuredClone(DEFAULT_VIP_PLANS_CONFIG),
    plansVersion: 1,
    discountRate: 0.95,
    discountVersion: 1,
    checkin: 150,
    checkinVersion: 1,
    limits: { voice: 3, basic_image: 3 },
    limitsVersion: 1,
    fallbacks: [],
    ...overrides,
  };
}

function createOrder(): MiniappPaymentOrderRow {
  return {
    id: 'MA-order-1',
    user_id: '00000000-0000-0000-0000-000000000001',
    status: 'pending',
    payment_type: 'wxpay',
    amount_cents: 600,
    credits_amount: 600,
    bonus_credits: 0,
    provider_transaction_id: null,
    credits_added: false,
    created_at: '2026-09-15T09:00:00.000Z',
    expires_at: '2026-09-15T09:15:00.000Z',
    paid_at: null,
    settled_by: null,
    product_type: 'credits',
    product_id: null,
    vip_duration_days: null,
    vip_bonus_credits: null,
    fulfillment_applied: false,
    vip_valid_until: null,
  };
}

describe('RechargeUseCase gateway failure', () => {
  beforeEach(() => {
    vi.mocked(readVipStrategy).mockReset();
    vi.mocked(readVipStrategy).mockResolvedValue(publishedStrategy());
  });

  it('marks the created order failed when the gateway rejects it', async () => {
    const order = createOrder();
    const orders = {
      create: vi.fn(async (input: { id: string }) => ({ ...order, id: input.id })),
      markFailed: vi.fn(async () => undefined),
    };
    const gateway = {
      createPayment: vi.fn(async () => ({ success: false, errorMessage: 'gateway down' })),
    };
    const usecase = new RechargeUseCase(orders as never, gateway as never);

    await expect(
      usecase.createOrder({
        userId: order.user_id,
        planId: 'plan-entry',
        clientIp: '203.0.113.10',
        paymentType: 'wxpay',
      })
    ).rejects.toMatchObject({ code: 'PAYMENT_INVALID_RESPONSE', statusCode: 502 });

    const createdId = vi.mocked(orders.create).mock.calls[0]?.[0].id;
    expect(createdId).toEqual(expect.stringMatching(/^EP[0-9a-f]{30}$/));
    expect(orders.markFailed).toHaveBeenCalledWith(createdId);
  });

  it('surfaces the persistence error when markFailed itself fails', async () => {
    const order = createOrder();
    const persistError = new Error('db down');
    const orders = {
      create: vi.fn(async () => order),
      markFailed: vi.fn(async () => {
        throw persistError;
      }),
    };
    const gateway = {
      createPayment: vi.fn(async () => ({ success: false, errorMessage: 'gateway down' })),
    };
    const usecase = new RechargeUseCase(orders as never, gateway as never);

    await expect(
      usecase.createOrder({
        userId: order.user_id,
        planId: 'plan-entry',
        clientIp: '203.0.113.10',
        paymentType: 'wxpay',
      })
    ).rejects.toThrow('db down');
  });
});

describe('RechargeUseCase product snapshots', () => {
  beforeEach(() => {
    vi.mocked(readVipStrategy).mockReset();
    vi.mocked(readVipStrategy).mockResolvedValue(publishedStrategy());
  });

  function harness() {
    const order = createOrder();
    const orders = {
      create: vi.fn(async (input: { id: string }) => ({ ...order, ...input })),
      markFailed: vi.fn(async () => undefined),
      attachProviderTransaction: vi.fn(async () => true),
    };
    const gateway = {
      createPayment: vi.fn(async () => ({
        success: true,
        paymentUrl: 'https://checkout.example/pay?session=tx_abc123',
        providerTransactionId: 'tx_abc123',
      })),
    };
    return {
      order,
      orders,
      gateway,
      usecase: new RechargeUseCase(orders as never, gateway as never),
    };
  }

  it('keeps a credits plan on the server price when VIP purchase is closed', async () => {
    const { order, orders, gateway, usecase } = harness();
    await usecase.createOrder({
      userId: order.user_id,
      planId: 'plan-entry',
      clientIp: '203.0.113.10',
      paymentType: 'wxpay',
    });
    expect(orders.create).toHaveBeenCalledWith(
      expect.objectContaining({
        product_type: 'credits',
        product_id: 'plan-entry',
        amount_cents: 600,
        credits_amount: 600,
        bonus_credits: 0,
        vip_duration_days: null,
        vip_bonus_credits: null,
      })
    );
    expect(gateway.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amount: '6.00', description: '星尘' })
    );
  });

  it('rejects VIP plans while the purchase switch is off and does not insert an order', async () => {
    const { order, orders, gateway, usecase } = harness();
    await expect(
      usecase.createOrder({
        userId: order.user_id,
        planId: 'month',
        clientIp: '203.0.113.10',
        paymentType: 'wxpay',
      })
    ).rejects.toThrow('VIP 购买未开放');
    expect(orders.create).not.toHaveBeenCalled();
    expect(gateway.createPayment).not.toHaveBeenCalled();
  });

  it('rejects the retired week plan like an unknown plan', async () => {
    vi.mocked(readVipStrategy).mockResolvedValue(publishedStrategy({ purchaseEnabled: true }));
    const week = harness();
    await expect(
      week.usecase.createOrder({
        userId: week.order.user_id,
        planId: 'week',
        clientIp: '203.0.113.10',
        paymentType: 'wxpay',
      })
    ).rejects.toThrow('支付套餐不存在');
    expect(week.orders.create).not.toHaveBeenCalled();
    expect(week.gateway.createPayment).not.toHaveBeenCalled();
  });

  it('snapshots month terms from the server catalog', async () => {
    vi.mocked(readVipStrategy).mockResolvedValue(publishedStrategy({ purchaseEnabled: true }));
    const month = harness();
    await month.usecase.createOrder({
      userId: month.order.user_id,
      planId: 'month',
      clientIp: '203.0.113.10',
      paymentType: 'alipay',
    });
    expect(month.orders.create).toHaveBeenCalledWith(
      expect.objectContaining({
        product_type: 'vip',
        product_id: 'month',
        amount_cents: 200,
        credits_amount: 0,
        bonus_credits: 0,
        vip_duration_days: 31,
        vip_bonus_credits: 3000,
      })
    );
    expect(month.gateway.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amount: '2.00', description: '月卡' })
    );
  });

  it('freezes both VIP gift wallets in a new order without changing the payment amount', async () => {
    const strategy = publishedStrategy({ purchaseEnabled: true });
    Object.assign(strategy.plans.month, {
      price_cents: 3888,
      bonus_credits: 2000,
      bonus_main_credits: 1000,
    });
    vi.mocked(readVipStrategy).mockResolvedValue(strategy);
    const month = harness();
    await month.usecase.createOrder({
      userId: month.order.user_id,
      planId: 'month',
      clientIp: '203.0.113.10',
      paymentType: 'alipay',
    });
    expect(month.orders.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount_cents: 3888,
        credits_amount: 0,
        bonus_credits: 0,
        vip_bonus_credits: 2000,
        vip_bonus_main_credits: 1000,
        vip_duration_days: 31,
      })
    );
    expect(month.gateway.createPayment).toHaveBeenCalledWith(
      expect.objectContaining({ amount: '38.88' })
    );
  });

  it('rejects an unknown plan before creating an order', async () => {
    const { order, orders, usecase } = harness();
    await expect(
      usecase.createOrder({
        userId: order.user_id,
        planId: 'not-a-plan',
        clientIp: '203.0.113.10',
        paymentType: 'wxpay',
      })
    ).rejects.toThrow('支付套餐不存在');
    expect(orders.create).not.toHaveBeenCalled();
  });

  it('keeps an existing order snapshot when the published price changes later', async () => {
    const plans = structuredClone(DEFAULT_VIP_PLANS_CONFIG);
    vi.mocked(readVipStrategy).mockImplementation(async () =>
      publishedStrategy({ purchaseEnabled: true, plans: structuredClone(plans) })
    );
    const { order, orders, usecase } = harness();
    await usecase.createOrder({
      userId: order.user_id,
      planId: 'month',
      clientIp: '203.0.113.10',
      paymentType: 'wxpay',
    });
    const first = vi.mocked(orders.create).mock.calls[0]?.[0];
    plans.month = { ...plans.month, price_cents: 2000, duration_days: 10 };
    await usecase.createOrder({
      userId: order.user_id,
      planId: 'month',
      clientIp: '203.0.113.10',
      paymentType: 'wxpay',
    });
    const second = vi.mocked(orders.create).mock.calls[1]?.[0];
    expect(first).toEqual(expect.objectContaining({ amount_cents: 200, vip_duration_days: 31 }));
    expect(second).toEqual(expect.objectContaining({ amount_cents: 2000, vip_duration_days: 10 }));
  });

  it('prices an in-window VIP order at the renewal price and snapshots the free-chat days', async () => {
    vi.mocked(readVipStrategy).mockResolvedValue(publishedStrategy({ purchaseEnabled: true }));
    // 默认月卡 200 分，续费价 180 分
    vi.mocked(readVipRenewalTermsForOrder).mockResolvedValueOnce({
      price_cents: 180,
      free_chat_days: 6,
    });
    const { order, orders, usecase } = harness();
    await usecase.createOrder({
      userId: order.user_id,
      planId: 'month',
      clientIp: '203.0.113.10',
      paymentType: 'wxpay',
    });
    expect(orders.create).toHaveBeenCalledWith(
      expect.objectContaining({
        product_type: 'vip',
        amount_cents: 180,
        vip_duration_days: 31,
        vip_renewal: true,
        vip_free_chat_days: 6,
      })
    );
  });

  it('keeps a VIP order outside the window at the published price', async () => {
    vi.mocked(readVipStrategy).mockResolvedValue(publishedStrategy({ purchaseEnabled: true }));
    const { order, orders, usecase } = harness();
    await usecase.createOrder({
      userId: order.user_id,
      planId: 'month',
      clientIp: '203.0.113.10',
      paymentType: 'wxpay',
    });
    expect(orders.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount_cents: 200, vip_renewal: false, vip_free_chat_days: null })
    );
  });

  it('keeps the month price when the renewal price is not below it', async () => {
    vi.mocked(readVipStrategy).mockResolvedValue(publishedStrategy({ purchaseEnabled: true }));
    // 默认月卡 200 分：续费价 5288 不低于原价，按原价成交，不打续费标记
    vi.mocked(readVipRenewalTermsForOrder).mockResolvedValueOnce({
      price_cents: 5288,
      free_chat_days: 6,
    });
    const { order, orders, usecase } = harness();
    await usecase.createOrder({
      userId: order.user_id,
      planId: 'month',
      clientIp: '203.0.113.10',
      paymentType: 'wxpay',
    });
    expect(orders.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount_cents: 200, vip_renewal: false, vip_free_chat_days: null })
    );
  });

  it('refuses to create a VIP order when the renewal terms cannot be read', async () => {
    vi.mocked(readVipStrategy).mockResolvedValue(publishedStrategy({ purchaseEnabled: true }));
    vi.mocked(readVipRenewalTermsForOrder).mockRejectedValueOnce(new Error('config down'));
    const { order, orders, gateway, usecase } = harness();
    await expect(
      usecase.createOrder({
        userId: order.user_id,
        planId: 'month',
        clientIp: '203.0.113.10',
        paymentType: 'wxpay',
      })
    ).rejects.toThrow('config down');
    expect(orders.create).not.toHaveBeenCalled();
    expect(gateway.createPayment).not.toHaveBeenCalled();
  });

  it('marks the order failed when the gateway rejects a VIP order', async () => {
    vi.mocked(readVipStrategy).mockResolvedValue(publishedStrategy({ purchaseEnabled: true }));
    const { order, orders } = harness();
    const gateway = {
      createPayment: vi.fn(async () => ({ success: false, errorMessage: 'gateway down' })),
    };
    const failing = new RechargeUseCase(orders as never, gateway as never);
    await expect(
      failing.createOrder({
        userId: order.user_id,
        planId: 'month',
        clientIp: '203.0.113.10',
        paymentType: 'wxpay',
      })
    ).rejects.toMatchObject({ code: 'PAYMENT_INVALID_RESPONSE', statusCode: 502 });
    expect(orders.markFailed).toHaveBeenCalledOnce();
  });

  it('does not call the gateway when the order insert fails', async () => {
    const order = createOrder();
    const orders = {
      create: vi.fn(async () => {
        throw new Error('db down');
      }),
      markFailed: vi.fn(async () => undefined),
    };
    const gateway = {
      createPayment: vi.fn(async () => ({
        success: true,
        paymentUrl: 'https://pay.example/checkout',
      })),
    };
    const usecase = new RechargeUseCase(orders as never, gateway as never);
    await expect(
      usecase.createOrder({
        userId: order.user_id,
        planId: 'plan-entry',
        clientIp: '203.0.113.10',
        paymentType: 'wxpay',
      })
    ).rejects.toThrow('db down');
    expect(gateway.createPayment).not.toHaveBeenCalled();
    expect(orders.markFailed).not.toHaveBeenCalled();
  });

  it('records the provider transaction before returning the checkout URL', async () => {
    const { order, orders, usecase } = harness();
    const data = await usecase.createOrder({
      userId: order.user_id,
      planId: 'plan-entry',
      clientIp: '203.0.113.10',
      paymentType: 'alipay',
    });
    const createdId = vi.mocked(orders.create).mock.calls[0]?.[0].id;
    expect(orders.attachProviderTransaction).toHaveBeenCalledWith(createdId, 'tx_abc123');
    expect(data.pay_url).toBe('https://checkout.example/pay?session=tx_abc123');
    expect(data.order.provider_transaction_id).toBe('tx_abc123');
  });

  it('preserves unknown writes for recovery without exposing checkout', async () => {
    const { order, orders, usecase } = harness();
    orders.attachProviderTransaction.mockRejectedValueOnce(new Error('db down'));
    await expect(
      usecase.createOrder({
        userId: order.user_id,
        planId: 'plan-entry',
        clientIp: '203.0.113.10',
        paymentType: 'alipay',
      })
    ).rejects.toMatchObject({ code: 'PAYMENT_CREATE_UNKNOWN', statusCode: 500 });
    expect(orders.markFailed).not.toHaveBeenCalled();

    orders.attachProviderTransaction.mockResolvedValueOnce(false);
    await expect(
      usecase.createOrder({
        userId: order.user_id,
        planId: 'plan-entry',
        clientIp: '203.0.113.10',
        paymentType: 'alipay',
      })
    ).rejects.toMatchObject({ code: 'PAYMENT_CREATE_UNKNOWN', statusCode: 500 });
    expect(orders.markFailed).not.toHaveBeenCalled();
  });

  it('keeps ambiguous creation outcomes recoverable', async () => {
    const { order, orders } = harness();
    const usecase = new RechargeUseCase(
      orders as never,
      {
        createPayment: async () => ({
          success: false,
          outcomeUnknown: true,
          errorMessage: 'timeout',
          errorClass: 'timeout',
        }),
      } as never
    );
    await expect(
      usecase.createOrder({
        userId: order.user_id,
        planId: 'plan-entry',
        clientIp: '203.0.113.10',
        paymentType: 'alipay',
      })
    ).rejects.toMatchObject({ code: 'PAYMENT_TIMEOUT', statusCode: 504 });
    expect(orders.markFailed).not.toHaveBeenCalled();
  });
});

describe('RechargeUseCase.retryOrder (superseded flow)', () => {
  function pendingEpayOrder(
    overrides: Partial<MiniappPaymentOrderRow> = {}
  ): MiniappPaymentOrderRow {
    return {
      ...createOrder(),
      id: 'EPaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      status: 'pending',
      payment_type: 'alipay',
      product_type: 'credits',
      product_id: 'plan-entry',
      amount_cents: 1580,
      credits_amount: 1580,
      bonus_credits: 100,
      provider_transaction_id: 'TTZF-OLD-1',
      created_at: new Date(Date.now() - 60_000).toISOString(),
      expires_at: new Date(Date.now() + 14 * 60_000).toISOString(),
      ...overrides,
    };
  }

  it('creates a new upstream order with inherited snapshot and supersedes the old pending order', async () => {
    const oldOrder = pendingEpayOrder();
    const store = new Map<string, MiniappPaymentOrderRow>([[oldOrder.id, oldOrder]]);
    const orders = {
      create: vi.fn(async (input: Record<string, unknown>) => {
        const created = { ...oldOrder, ...input, id: String(input.id) } as MiniappPaymentOrderRow;
        store.set(created.id, created);
        return created;
      }),
      markFailed: vi.fn(async () => undefined),
      attachProviderTransaction: vi.fn(async () => true),
      acceptGatewayOrder: vi.fn(async () => true),
      findByIdForUser: vi.fn(async (id: string, userId: string) => {
        const row = store.get(id);
        return row && row.user_id === userId ? row : null;
      }),
      findById: vi.fn(async (id: string) => store.get(id) ?? null),
      complete: vi.fn(),
      reopenExpired: vi.fn(),
      supersedeOrder: vi.fn(async () => true),
    };
    const gateway = {
      merchantPid: '1001',
      queryOrder: vi.fn(async () => ({ success: true, paid: false, status: 'pending' as const })),
      createPayment: vi.fn(async () => ({
        success: true,
        paymentUrl: 'https://pay.example/new',
        providerTransactionId: 'TTZF-NEW-2',
      })),
    };
    const usecase = new RechargeUseCase(orders as never, gateway as never);

    const res = await usecase.retryOrder({
      orderId: oldOrder.id,
      userId: oldOrder.user_id,
      paymentType: 'wxpay',
      clientIp: '203.0.113.10',
      clientSurface: 'android',
    });

    expect(res.already_paid).toBe(false);
    expect(res.pay_url).toBe('https://pay.example/new');
    expect(res.superseded_order_id).toBe(oldOrder.id);
    expect(res.order.id).not.toBe(oldOrder.id);
    expect(res.order.payment_type).toBe('wxpay');
    expect(res.order.client_surface).toBe('android');
    expect(res.order.amount_cents).toBe(1580);
    expect(orders.create).toHaveBeenCalledWith(
      expect.objectContaining({ client_surface: 'android' })
    );
    expect(orders.supersedeOrder).toHaveBeenCalledWith(oldOrder.id, res.order.id);
    expect(gateway.queryOrder).toHaveBeenCalledTimes(1);
  });

  it('returns already_paid without creating a new order when live query settles the old order', async () => {
    const oldOrder = pendingEpayOrder();
    const completedOrder: MiniappPaymentOrderRow = {
      ...oldOrder,
      status: 'completed',
      credits_added: true,
      fulfillment_applied: true,
      paid_at: new Date().toISOString(),
      settled_by: 'query',
    };
    let settled = false;
    const orders = {
      create: vi.fn(),
      markFailed: vi.fn(),
      attachProviderTransaction: vi.fn(async () => true),
      findByIdForUser: vi.fn(async () => (settled ? completedOrder : oldOrder)),
      findById: vi.fn(async () => (settled ? completedOrder : oldOrder)),
      complete: vi.fn(async () => {
        settled = true;
        return completedOrder;
      }),
      reopenExpired: vi.fn(),
      supersedeOrder: vi.fn(),
    };
    const gateway = {
      queryOrder: vi.fn(async () => ({
        success: true,
        paid: true,
        amount: '15.80',
        tradeNo: 'TTZF-OLD-1',
        status: 'completed' as const,
      })),
      createPayment: vi.fn(),
    };
    const usecase = new RechargeUseCase(orders as never, gateway as never);

    const res = await usecase.retryOrder({
      orderId: oldOrder.id,
      userId: oldOrder.user_id,
      clientIp: '203.0.113.10',
    });

    expect(res).toEqual({
      already_paid: true,
      order: expect.objectContaining({ id: oldOrder.id, status: 'completed' }),
      pay_url: null,
    });
    expect(gateway.createPayment).not.toHaveBeenCalled();
    expect(orders.supersedeOrder).not.toHaveBeenCalled();
  });

  it('does not supersede the old pending order when upstream gateway creation fails', async () => {
    const oldOrder = pendingEpayOrder();
    const orders = {
      create: vi.fn(async (input: Record<string, unknown>) => ({ ...oldOrder, ...input })),
      markFailed: vi.fn(async () => undefined),
      attachProviderTransaction: vi.fn(async () => true),
      findByIdForUser: vi.fn(async () => oldOrder),
      findById: vi.fn(async () => oldOrder),
      complete: vi.fn(),
      reopenExpired: vi.fn(),
      supersedeOrder: vi.fn(),
    };
    const gateway = {
      queryOrder: vi.fn(async () => ({ success: true, paid: false, status: 'pending' as const })),
      createPayment: vi.fn(async () => ({
        success: false,
        errorClass: 'provider_unavailable' as const,
        outcomeUnknown: false,
      })),
    };
    const usecase = new RechargeUseCase(orders as never, gateway as never);

    await expect(
      usecase.retryOrder({
        orderId: oldOrder.id,
        userId: oldOrder.user_id,
        clientIp: '203.0.113.10',
      })
    ).rejects.toMatchObject({ code: 'PAYMENT_PROVIDER_UNAVAILABLE', statusCode: 503 });
    expect(orders.supersedeOrder).not.toHaveBeenCalled();
  });

  it('rejects expired orders with PAYMENT_ORDER_NOT_RETRYABLE (409)', async () => {
    const expiredOrder = pendingEpayOrder({
      status: 'expired',
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    });
    const orders = {
      create: vi.fn(),
      markFailed: vi.fn(),
      attachProviderTransaction: vi.fn(),
      findByIdForUser: vi.fn(async () => expiredOrder),
      findById: vi.fn(async () => expiredOrder),
      complete: vi.fn(),
      reopenExpired: vi.fn(),
      supersedeOrder: vi.fn(),
    };
    const gateway = {
      queryOrder: vi.fn(async () => ({ success: true, paid: false, status: 'pending' as const })),
      createPayment: vi.fn(),
    };
    const usecase = new RechargeUseCase(orders as never, gateway as never);

    await expect(
      usecase.retryOrder({
        orderId: expiredOrder.id,
        userId: expiredOrder.user_id,
        clientIp: '203.0.113.10',
      })
    ).rejects.toMatchObject({ code: 'PAYMENT_ORDER_NOT_RETRYABLE', statusCode: 409 });
  });
});
