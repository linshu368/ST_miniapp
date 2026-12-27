import { getDomainDb } from '../../lib/supabase.js';
import type {
  ClientSurface,
  PaymentOrder,
  PaymentOrderStatus,
  PaymentProductType,
  PaymentSettlementSource,
  PaymentType,
} from '@miniapp/shared';

export interface MiniappPaymentOrderRow {
  id: string;
  user_id: string;
  status: PaymentOrderStatus;
  payment_type: PaymentType;
  amount_cents: number;
  credits_amount: number;
  bonus_credits: number;
  provider_transaction_id: string | null;
  credits_added: boolean;
  created_at: string;
  expires_at: string;
  paid_at: string | null;
  /** 入账获胜路径；migration 103 之前入账的历史订单为 null */
  settled_by: PaymentSettlementSource | null;
  /** 建单时使用的支付商户号（pid），历史行为 null */
  merchant_pid?: string | null;
  product_type: PaymentProductType;
  product_id: string | null;
  vip_duration_days: number | null;
  vip_bonus_credits: number | null;
  vip_bonus_main_credits?: number;
  /** 临期续费快照（20261218_vip_renewal_discount.sql）；旧行默认 false / null */
  vip_renewal?: boolean;
  vip_free_chat_days?: number | null;
  fulfillment_applied: boolean;
  vip_valid_until: string | null;
  superseded_by_order_id?: string | null;
  superseded_at?: string | null;
  /** 下单时的实际客户端来源端（telegram / web / android），历史行为 null */
  client_surface?: ClientSurface | null;
}

export interface CreateMiniappPaymentOrderInput {
  id: string;
  user_id: string;
  status?: PaymentOrderStatus;
  merchant_pid?: string | null;
  client_surface?: ClientSurface | null;
  payment_type: PaymentType;
  amount_cents: number;
  credits_amount: number;
  bonus_credits: number;
  expires_at: string;
  product_type: PaymentProductType;
  product_id: string;
  vip_duration_days: number | null;
  vip_bonus_credits: number | null;
  vip_bonus_main_credits?: number;
  vip_renewal?: boolean;
  vip_free_chat_days?: number | null;
}

export interface PaymentOperationEventInput {
  event_key: string;
  order_id: string | null;
  user_id: string | null;
  event_kind:
    | 'checkout_confirmation'
    | 'order_creation'
    | 'order_superseded'
    | 'gateway_create'
    | 'webhook'
    | 'return'
    | 'payment_query'
    | 'settlement'
    | 'fast_reconcile'
    | 'expiry_reconcile';
  stage: 'order' | 'checkout' | 'gateway' | 'callback' | 'query' | 'settlement';
  outcome: 'started' | 'succeeded' | 'failed' | 'unpaid' | 'paid' | 'skipped';
  source: 'client' | 'backend' | 'gateway' | 'cron';
  trigger:
    | 'initial_open'
    | 'reopen'
    | 'retry_order'
    | 'webhook'
    | 'return'
    | 'user_poll'
    | 'fast_reconcile'
    | 'expiry_reconcile'
    | 'create_order'
    | 'settlement';
  error_class?: string | null;
  duration_ms?: number | null;
  occurred_at: string;
  metadata?: Record<string, string | number | boolean | null>;
}

/** 日报按天全量取，单页上限只是为了不把一天的订单压成一次超大响应。 */
const REPORT_PAGE_SIZE = 500;

export class MiniappPaymentOrderRepository {
  private readonly db = getDomainDb('billing');

  async create(input: CreateMiniappPaymentOrderInput): Promise<MiniappPaymentOrderRow> {
    const { data, error } = await this.db.from('payment_orders').insert(input).select('*').single();
    if (error) throw new Error(`创建支付订单失败：${error.message}`, { cause: error });
    return data as MiniappPaymentOrderRow;
  }

  async findById(id: string): Promise<MiniappPaymentOrderRow | null> {
    const { data, error } = await this.db
      .from('payment_orders')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error(`查询支付订单失败：${error.message}`, { cause: error });
    return (data as MiniappPaymentOrderRow | null) ?? null;
  }

  async findByIdForUser(id: string, userId: string): Promise<MiniappPaymentOrderRow | null> {
    const { data, error } = await this.db
      .from('payment_orders')
      .select('*')
      .eq('id', id)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw new Error(`查询用户支付订单失败：${error.message}`, { cause: error });
    return (data as MiniappPaymentOrderRow | null) ?? null;
  }

  async hasCompletedOrderForUser(userId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from('payment_orders')
      .select('id')
      .eq('user_id', userId)
      .eq('status', 'completed')
      .limit(1);
    if (error) throw new Error(`查询用户历史付费订单失败：${error.message}`, { cause: error });
    return Array.isArray(data) && data.length > 0;
  }

  /** event_key 是事实的去重键：同一事实重复上报（如对账每轮都看到同一异常）直接忽略，不算失败。
   *  事件表在 ops（不经 PostgREST 暴露），经 billing.record_payment_event 写入：与订单读写同一通道，
   *  不依赖各 Railway 服务的 Prisma 连接配置（对账 / payment-cron 的 DATABASE_URL 与主服务不同）。 */
  async recordOperationEvent(input: PaymentOperationEventInput): Promise<void> {
    const { error } = await this.db
      .rpc('record_payment_event', {
        p_event_key: input.event_key,
        p_order_id: input.order_id,
        p_user_id: input.user_id,
        p_event_kind: input.event_kind,
        p_stage: input.stage,
        p_outcome: input.outcome,
        p_source: input.source,
        p_trigger: input.trigger,
        p_error_class: input.error_class ?? null,
        p_duration_ms: input.duration_ms ?? null,
        p_occurred_at: input.occurred_at,
        p_metadata: input.metadata ?? {},
      })
      .abortSignal(AbortSignal.timeout(5_000));
    if (error) throw new Error(`记录支付操作事件失败：${error.message}`, { cause: error });
  }

  async listByUser(input: {
    userId: string;
    status?: PaymentOrderStatus;
    cursor?: string;
    limit: number;
  }): Promise<MiniappPaymentOrderRow[]> {
    let query = this.db
      .from('payment_orders')
      .select('*')
      .eq('user_id', input.userId)
      .order('created_at', { ascending: false })
      .limit(input.limit);

    if (input.status) {
      query = query.eq('status', input.status);
    } else {
      // creating（预占态）与 superseded（已被续付新单替代）均属内部过程态，不向用户订单列表暴露。
      query = query.not('status', 'in', '(creating,superseded)');
    }
    if (input.cursor) {
      query = query.lt('created_at', input.cursor);
    }

    const { data, error } = await query;
    if (error) throw new Error(`查询支付订单列表失败：${error.message}`, { cause: error });
    return (data ?? []) as MiniappPaymentOrderRow[];
  }

  /**
   * 回调监控日报口径：按 created_at 取一整天的订单。
   * 划天用 created_at 而不是 paid_at，问的是「当天下的单最后由哪条路径入账」，
   * 跨天才入账的订单仍归它下单的那天，否则兜底路径的耗时会被算到第二天。
   */
  async listCreatedBetween(input: {
    since: string;
    until: string;
    status?: PaymentOrderStatus;
  }): Promise<MiniappPaymentOrderRow[]> {
    const rows: MiniappPaymentOrderRow[] = [];

    for (let offset = 0; ; offset += REPORT_PAGE_SIZE) {
      let query = this.db
        .from('payment_orders')
        .select('*')
        .gte('created_at', input.since)
        .lt('created_at', input.until)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + REPORT_PAGE_SIZE - 1);

      if (input.status) {
        query = query.eq('status', input.status);
      }

      const { data, error } = await query;
      if (error) throw new Error(`查询区间支付订单失败：${error.message}`, { cause: error });

      const page = (data ?? []) as MiniappPaymentOrderRow[];
      rows.push(...page);
      if (page.length < REPORT_PAGE_SIZE) return rows;
    }
  }

  async expirePendingForUser(userId: string): Promise<number> {
    const { data, error } = await this.db.rpc('expire_payment_orders', {
      p_user_id: userId,
    });
    if (error) throw new Error(`过期用户支付订单失败：${error.message}`, { cause: error });
    return typeof data === 'number' ? data : 0;
  }

  async expireAllPending(): Promise<number> {
    const { data, error } = await this.db.rpc('expire_payment_orders', {
      p_user_id: null,
    });
    if (error) throw new Error(`过期支付订单失败：${error.message}`, { cause: error });
    return typeof data === 'number' ? data : 0;
  }

  /** 领取到期的对账任务（billing.payment_reconcile_jobs）：库里同一事务清掉已入账/已终结/出窗口的任务，
   *  超期无平台单号的 creating 自动收口为 failed，按指数退避排好下一次并返回当前商户订单行。多实例 SKIP LOCKED 不重复领取。 */
  async claimDueReconciliations(input: {
    now: string;
    windowStart: string;
    limit: number;
    baseDelaySeconds: number;
    maxDelaySeconds: number;
    merchantPid?: string | null;
    signal?: AbortSignal;
  }): Promise<MiniappPaymentOrderRow[]> {
    const { data, error } = await this.db
      .rpc('claim_payment_reconcile_jobs', {
        p_now: input.now,
        p_window_start: input.windowStart,
        p_limit: input.limit,
        p_base_delay_seconds: input.baseDelaySeconds,
        p_max_delay_seconds: input.maxDelaySeconds,
        ...(input.merchantPid ? { p_merchant_pid: input.merchantPid } : {}),
      })
      .abortSignal(input.signal ?? AbortSignal.timeout(5_000));

    if (error) throw new Error(`领取待对账支付订单失败：${error.message}`, { cause: error });
    return (data ?? []) as MiniappPaymentOrderRow[];
  }

  /** 建单结果未知（超时/500/写库异常）时显式加入对账队列，由后台在 4 小时窗口内查单收敛。 */
  async enqueueReconciliation(orderId: string): Promise<boolean> {
    const { data, error } = await this.db
      .rpc('enqueue_payment_reconcile_job', { p_order_id: orderId })
      .abortSignal(AbortSignal.timeout(5_000));
    if (error) throw new Error(`加入支付对账队列失败：${error.message}`, { cause: error });
    return data === true;
  }

  async recordReconcileUnpaid(input: {
    orderId: string;
    claimedAt: string;
    signal?: AbortSignal;
  }): Promise<{ confirmations: number; stopped: boolean; recorded: boolean }> {
    const { data, error } = await this.db
      .rpc('record_payment_reconcile_unpaid', {
        p_order_id: input.orderId,
        p_claimed_at: input.claimedAt,
      })
      .abortSignal(
        AbortSignal.any([AbortSignal.timeout(5_000), ...(input.signal ? [input.signal] : [])])
      );
    if (error) throw new Error('记录支付待付查单次数失败', { cause: error });
    const row: unknown = Array.isArray(data) ? data[0] : null;
    if (
      !row ||
      typeof row !== 'object' ||
      !('confirmations' in row) ||
      typeof row.confirmations !== 'number' ||
      !Number.isInteger(row.confirmations) ||
      row.confirmations < 0 ||
      row.confirmations > 3 ||
      !('stopped' in row) ||
      typeof row.stopped !== 'boolean' ||
      !('recorded' in row) ||
      typeof row.recorded !== 'boolean'
    )
      throw new Error('支付待付查单计数响应无效');
    return { confirmations: row.confirmations, stopped: row.stopped, recorded: row.recorded };
  }

  /** 查单确认未支付且超过本地期限后标记过期；迟到支付仍允许恢复履约。 */
  async expirePendingById(id: string): Promise<boolean> {
    const { data, error } = await this.db
      .from('payment_orders')
      .update({ status: 'expired' })
      .eq('id', id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (error) throw new Error(`关闭支付订单失败：${error.message}`, { cause: error });
    return data !== null;
  }

  async expirePendingByIdForUser(id: string, userId: string): Promise<void> {
    const { error } = await this.db
      .from('payment_orders')
      .update({ status: 'expired' })
      .eq('id', id)
      .eq('user_id', userId)
      .eq('status', 'pending')
      .lte('expires_at', new Date().toISOString());

    if (error) throw new Error(`过期支付订单失败：${error.message}`, { cause: error });
  }

  /** 把已超时但未履约的订单放回 pending，让迟到的已验签回调还能补账。
   *  履约 RPC 只接受 pending。VIP 的 credits_added 恒为 false，所以还必须看 fulfillment_applied，
   *  避免把已经发过会员的过期行重新打开。 */
  async reopenExpired(id: string): Promise<void> {
    const { error } = await this.db
      .from('payment_orders')
      .update({ status: 'pending' })
      .eq('id', id)
      .eq('status', 'expired')
      .eq('credits_added', false)
      .eq('fulfillment_applied', false);

    if (error) throw new Error(`恢复超时支付订单失败：${error.message}`, { cause: error });
  }

  /** 网关确认建单成功后原子绑定平台单号并从 creating 推进为 pending（触发器同步入队对账）。 */
  async acceptGatewayOrder(id: string, providerTransactionId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from('payment_orders')
      .update({ status: 'pending', provider_transaction_id: providerTransactionId })
      .eq('id', id)
      .eq('status', 'creating')
      .is('provider_transaction_id', null)
      .select('id')
      .maybeSingle();
    if (error) throw new Error(`确认支付平台建单失败：${error.message}`, { cause: error });
    if (data !== null) return true;
    return this.attachProviderTransaction(id, providerTransactionId);
  }

  /** 原子将待付旧单推进为 superseded 并绑定接替新单 ID；防并发双替或覆盖已履约单。 */
  async supersedeOrder(oldOrderId: string, newOrderId: string): Promise<boolean> {
    const { data, error } = await this.db
      .rpc('supersede_payment_order', {
        p_old_order_id: oldOrderId,
        p_new_order_id: newOrderId,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    if (error) throw new Error(`替代旧支付订单失败：${error.message}`, { cause: error });
    return data === true;
  }

  /** 以 CAS 固定首次交易号，允许通知先到/重复关联，永远不覆盖其他交易号。 */
  async attachProviderTransaction(id: string, providerTransactionId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from('payment_orders')
      .update({ provider_transaction_id: providerTransactionId })
      .eq('id', id)
      .in('status', ['creating', 'pending', 'expired', 'superseded'])
      .is('provider_transaction_id', null)
      .select('id')
      .maybeSingle();
    if (error) throw new Error(`记录支付平台单号失败：${error.message}`, { cause: error });
    if (data !== null) return true;
    const existing = await this.findById(id);
    return existing?.provider_transaction_id === providerTransactionId;
  }

  async markFailed(id: string): Promise<void> {
    const { error } = await this.db
      .from('payment_orders')
      .update({ status: 'failed' })
      .eq('id', id)
      .in('status', ['creating', 'pending'])
      .is('provider_transaction_id', null);
    if (error) throw new Error(`标记支付订单失败失败：${error.message}`, { cause: error });
  }

  async complete(
    id: string,
    providerTransactionId: string | null,
    settledBy: PaymentSettlementSource
  ): Promise<MiniappPaymentOrderRow> {
    const { data, error } = await this.db.rpc('complete_payment_order', {
      p_order_id: id,
      p_provider_transaction_id: providerTransactionId,
      p_settled_by: settledBy,
    });
    if (error) throw new Error(`完成支付订单失败：${error.message}`, { cause: error });
    return data as MiniappPaymentOrderRow;
  }
}

export function toPaymentOrder(row: MiniappPaymentOrderRow): PaymentOrder {
  return {
    id: row.id,
    status: row.status,
    payment_type: row.payment_type,
    amount_cents: row.amount_cents,
    credits_amount: row.credits_amount,
    bonus_credits: row.bonus_credits,
    created_at: row.created_at,
    expires_at: row.expires_at,
    paid_at: row.paid_at,
    provider_transaction_id: row.provider_transaction_id,
    settled_by: row.settled_by,
    product_type: row.product_type,
    product_id: row.product_id,
    fulfillment_applied: row.fulfillment_applied,
    vip_duration_days: row.vip_duration_days,
    vip_bonus_credits: row.vip_bonus_credits,
    vip_bonus_main_credits: row.vip_bonus_main_credits ?? 0,
    vip_valid_until: row.vip_valid_until,
    ...(row.superseded_by_order_id !== undefined
      ? { superseded_by_order_id: row.superseded_by_order_id }
      : {}),
    ...(row.superseded_at !== undefined ? { superseded_at: row.superseded_at } : {}),
    ...(row.client_surface !== undefined ? { client_surface: row.client_surface } : {}),
  };
}
