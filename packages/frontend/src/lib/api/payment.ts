'use client';

import { useEffect } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import type {
  CreatePaymentOrderData,
  CreatePaymentOrderRequest,
  GetDailyCheckinData,
  GetPaymentOrderData,
  GetPaymentOrdersData,
  GetPaymentOrdersQuery,
  GetPaymentPlansData,
  GetWalletBalanceData,
  GetWalletSpendingData,
  PaymentOrderStatus,
  PaymentType,
  PostDailyCheckinData,
  RetryPaymentOrderData,
  RetryPaymentOrderRequest,
} from '@miniapp/shared';

import { apiClient } from './client';
import type { RequestPriority } from './request-concurrency';
import { useRefetchOnForeground } from './use-refetch-on-foreground';

// ==== Query Keys ====
export const paymentKeys = {
  all: ['payment'] as const,
  plans: () => [...paymentKeys.all, 'plans'] as const,
  orders: () => [...paymentKeys.all, 'orders'] as const,
  ordersList: (status: PaymentOrderStatus | 'all') =>
    [...paymentKeys.orders(), 'list', status] as const,
  order: (id: string) => [...paymentKeys.orders(), 'detail', id] as const,
  recentOrders: () => [...paymentKeys.orders(), 'recent'] as const,
  wallet: () => [...paymentKeys.all, 'wallet'] as const,
  spending: () => [...paymentKeys.wallet(), 'spending'] as const,
  checkin: () => [...paymentKeys.wallet(), 'checkin'] as const,
};

// ==== 纯 fetch 函数（私有）====

async function fetchPlans(priority: RequestPriority = 'background'): Promise<GetPaymentPlansData> {
  // 附带登录态以便服务端判定新人首充资格；后端 /api/payment/plans 支持可选登录，游客仍正常返回公开套餐。
  // 充值/VIP 主视图传 critical 避开 2.2–2.5s 队列等待，个人页等次要入口保持 background。
  return apiClient<GetPaymentPlansData>('/api/payment/plans', { queuePriority: priority });
}

/**
 * [EXP: stage4-2026-12-29-in-chat-checkout] 聊天室内触发余额不足时同点分桶并预取套餐。
 * 带 2.5s 有界超时并回写 paymentKeys.plans() 缓存，使抽屉秒开、Control 跳充值页也免二次拉取。
 */
export async function fetchPaymentPlansForInChatCheckout(
  queryClient: QueryClient
): Promise<GetPaymentPlansData> {
  const data = await apiClient<GetPaymentPlansData>(
    '/api/payment/plans?trigger=in_chat_insufficient',
    {
      queuePriority: 'critical',
      timeoutMs: 2_500,
    }
  );
  queryClient.setQueryData<GetPaymentPlansData>(paymentKeys.plans(), data);
  return data;
}

async function fetchOrder(id: string): Promise<GetPaymentOrderData> {
  // 支付回跳进订单页时立即插队查单，避免被侧边/个人页次级请求阻塞。
  return apiClient<GetPaymentOrderData>(`/api/payment/orders/${encodeURIComponent(id)}`, {
    queuePriority: 'critical',
  });
}

async function fetchOrders(
  query: GetPaymentOrdersQuery,
  priority?: RequestPriority
): Promise<GetPaymentOrdersData> {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return apiClient<GetPaymentOrdersData>(`/api/payment/orders${qs ? `?${qs}` : ''}`, {
    ...(priority ? { queuePriority: priority } : {}),
  });
}

async function postCreateOrder(body: CreatePaymentOrderRequest): Promise<CreatePaymentOrderData> {
  // 与后端支付上游 15s 超时匹配，并走 critical 队列避免被后台轮询阻塞。
  return apiClient<CreatePaymentOrderData>('/api/payment/orders', {
    method: 'POST',
    body: JSON.stringify(body),
    queuePriority: 'critical',
    timeoutMs: 22_000,
  });
}

async function postRetryOrder(input: {
  orderId: string;
  paymentType?: PaymentType;
}): Promise<RetryPaymentOrderData> {
  const body: RetryPaymentOrderRequest = input.paymentType
    ? { payment_type: input.paymentType }
    : {};
  // 包含 1 次实时查单（5s 上限）+ 1 次上游建单（15s 上限），留足余量并走 critical 队列。
  return apiClient<RetryPaymentOrderData>(
    `/api/payment/orders/${encodeURIComponent(input.orderId)}/retry`,
    {
      method: 'POST',
      body: JSON.stringify(body),
      queuePriority: 'critical',
      timeoutMs: 25_000,
    }
  );
}

async function fetchWalletBalance(signal?: AbortSignal): Promise<GetWalletBalanceData> {
  // Profile shell 不等待余额，但余额卡仍是首屏唯一立即读取的数据；保留 critical 槽，
  // 避免签到、VIP、社区等次级读取先占满连接后让金额长时间停在占位态。
  return apiClient<GetWalletBalanceData>('/api/wallet/balance', {
    queuePriority: 'critical',
    signal,
  });
}

async function fetchWalletSpending(priority?: RequestPriority): Promise<GetWalletSpendingData> {
  return apiClient<GetWalletSpendingData>('/api/wallet/spending', {
    ...(priority ? { queuePriority: priority } : {}),
  });
}

async function fetchDailyCheckin(): Promise<GetDailyCheckinData> {
  return apiClient<GetDailyCheckinData>('/api/wallet/checkin', { queuePriority: 'background' });
}

async function postDailyCheckin(): Promise<PostDailyCheckinData> {
  // POST /api/wallet/checkin 由 client.ts 的 resolveRequestPriority 统一提升为 critical 队列。
  return apiClient<PostDailyCheckinData>('/api/wallet/checkin', { method: 'POST' });
}

// ==== React Query hooks（业务层唯一入口）====

export function usePaymentPlansQuery({
  enabled = true,
  priority = 'background',
}: { enabled?: boolean; priority?: RequestPriority } = {}) {
  return useQuery<GetPaymentPlansData>({
    queryKey: paymentKeys.plans(),
    queryFn: () => fetchPlans(priority),
    enabled,
    // 响应同时包含运营可热更的余额不足提示语，每次进入充值页都拉取最新值。
    staleTime: 0,
    refetchOnMount: 'always',
  });
}

/** 下单：成功后把订单塞进详情与最近订单缓存（让返回重试立刻识别旧单），并 invalidate 列表 */
export function useCreatePaymentOrderMutation() {
  const qc = useQueryClient();
  return useMutation<CreatePaymentOrderData, Error, CreatePaymentOrderRequest>({
    mutationFn: postCreateOrder,
    onSuccess: (data) => {
      qc.setQueryData<GetPaymentOrderData>(paymentKeys.order(data.order.id), {
        order: data.order,
      });
      qc.setQueryData<GetPaymentOrdersData>(paymentKeys.recentOrders(), (prev) => {
        const rest = (prev?.items ?? []).filter((item) => item.id !== data.order.id);
        return { items: [data.order, ...rest].slice(0, 5), next_cursor: prev?.next_cursor ?? null };
      });
      void qc.invalidateQueries({ queryKey: paymentKeys.orders() });
    },
  });
}

/** 续付/换渠道：服务端先查旧单防重付，未付时刷新上游单号并替代旧单；前端同步更新缓存。 */
export function useRetryPaymentOrderMutation() {
  const qc = useQueryClient();
  return useMutation<RetryPaymentOrderData, Error, { orderId: string; paymentType?: PaymentType }>({
    mutationFn: postRetryOrder,
    onSuccess: (data, variables) => {
      qc.setQueryData<GetPaymentOrderData>(paymentKeys.order(data.order.id), {
        order: data.order,
      });
      const supersededId =
        data.superseded_order_id ?? (data.already_paid ? null : variables.orderId);
      qc.setQueryData<GetPaymentOrdersData>(paymentKeys.recentOrders(), (prev) => {
        const rest = (prev?.items ?? []).filter(
          (item) => item.id !== data.order.id && item.id !== supersededId
        );
        return { items: [data.order, ...rest].slice(0, 5), next_cursor: prev?.next_cursor ?? null };
      });
      void qc.invalidateQueries({ queryKey: paymentKeys.orders() });
    },
  });
}

/** 订单详情 + 2s 轮询；pending 轮询、其它状态停 */
export function usePaymentOrderQuery(orderId: string | undefined) {
  return useQuery<GetPaymentOrderData>({
    queryKey: orderId ? paymentKeys.order(orderId) : paymentKeys.orders(),
    enabled: !!orderId,
    queryFn: async () => {
      if (!orderId) throw new Error('order id is required');
      return fetchOrder(orderId);
    },
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return 2_000;
      return data.order.status === 'pending' ? 2_000 : false;
    },
    // 支付中页可见时保持轮询，避免返回再进跳失准
    refetchIntervalInBackground: false,
  });
}

/**
 * 最近 5 笔订单，供充值/VIP 页判断"继续支付旧单"和"多次失败联系客服"。
 * 走 background 队列且不参与页面 ready；挂在 orders() 下，下单成功与回前台的失效会一并刷新。
 */
export function useRecentPaymentOrdersQuery({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery<GetPaymentOrdersData>({
    queryKey: paymentKeys.recentOrders(),
    queryFn: () => fetchOrders({ limit: 5 }, 'background'),
    enabled,
    staleTime: 15_000,
    retry: false,
  });
}

export function useWalletBalanceQuery() {
  return useQuery<GetWalletBalanceData>({
    queryKey: paymentKeys.wallet(),
    queryFn: ({ signal }) => fetchWalletBalance(signal),
    staleTime: 15_000,
  });
}

export function prefetchWalletBalanceQuery(queryClient: QueryClient): Promise<void> {
  return queryClient.prefetchQuery({
    queryKey: paymentKeys.wallet(),
    queryFn: ({ signal }) => fetchWalletBalance(signal),
    staleTime: 15_000,
  });
}

export function useWalletCredits(): number {
  const { data } = useWalletBalanceQuery();
  return data?.credits ?? 0;
}

export function useWalletSpendingQuery({ priority }: { priority?: RequestPriority } = {}) {
  return useQuery<GetWalletSpendingData>({
    queryKey: paymentKeys.spending(),
    queryFn: () => fetchWalletSpending(priority),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchInterval: (query) =>
      query.state.data?.items.some((item) => item.status === 'pending') ? 3_000 : false,
  });
}

export function useDailyCheckinQuery({ enabled = true }: { enabled?: boolean } = {}) {
  const query = useQuery<GetDailyCheckinData>({
    queryKey: paymentKeys.checkin(),
    queryFn: fetchDailyCheckin,
    enabled,
    staleTime: 30_000,
  });
  const { refetch } = query;
  useRefetchOnForeground(refetch, enabled);
  const canClaim = query.data?.checkin.can_claim;
  const nextClaimAt = query.data?.checkin.next_claim_at;
  useEffect(() => {
    if (canClaim !== false || !nextClaimAt) return;
    const waitMs = Date.parse(nextClaimAt) - Date.now();
    if (!Number.isFinite(waitMs)) return;
    // 跨零点只回读一次服务端资格；不在客户端发奖或增加常驻轮询。
    const timer = window.setTimeout(
      () => void refetch({ cancelRefetch: false }),
      Math.max(0, waitMs) + 100
    );
    return () => window.clearTimeout(timer);
  }, [canClaim, enabled, nextClaimAt, refetch]);
  return query;
}

export function useDailyCheckinMutation() {
  const qc = useQueryClient();
  return useMutation<PostDailyCheckinData, Error>({
    mutationFn: postDailyCheckin,
    onSuccess: (data) => {
      qc.setQueryData<GetWalletBalanceData>(paymentKeys.wallet(), data.wallet);
      // 先用已到账结果收起领取入口，不必等待后续读取才能显示已签到。
      qc.setQueryData<GetDailyCheckinData>(paymentKeys.checkin(), {
        checkin: {
          can_claim: false,
          last_claimed_at: data.checkin.claimed_at,
          next_claim_at: data.checkin.next_claim_at,
          reward_credits: data.checkin.reward_credits,
          base_reward_credits: data.checkin.base_reward_credits,
          vip_reward_credits: data.checkin.vip_reward_credits,
        },
      });
      void qc.invalidateQueries({ queryKey: paymentKeys.checkin() });
      void qc.invalidateQueries({ queryKey: paymentKeys.spending() });
    },
  });
}

/** 流水列表：游标分页无限滚动 */
export function usePaymentOrdersInfiniteQuery(
  statusFilter: PaymentOrderStatus | 'all' = 'all',
  pageSize = 20,
  options?: { priority?: RequestPriority }
) {
  return useInfiniteQuery<
    GetPaymentOrdersData,
    Error,
    InfiniteData<GetPaymentOrdersData, string | undefined>,
    ReturnType<typeof paymentKeys.ordersList>,
    string | undefined
  >({
    queryKey: paymentKeys.ordersList(statusFilter),
    initialPageParam: undefined,
    queryFn: async ({ pageParam }) => {
      const query: GetPaymentOrdersQuery = {
        limit: pageSize,
        ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      };
      return fetchOrders(query, options?.priority);
    },
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });
}
