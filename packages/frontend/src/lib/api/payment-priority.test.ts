import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueryFunctionContext } from '@tanstack/react-query';

const hooks = vi.hoisted(() => ({ query: vi.fn(), infiniteQuery: vi.fn() }));
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<typeof import('@tanstack/react-query')>()),
  useQuery: hooks.query,
  useInfiniteQuery: hooks.infiniteQuery,
}));
vi.mock('./client', () => ({ apiClient: vi.fn(), ApiClientError: class extends Error {} }));

import { apiClient } from './client';
import {
  usePaymentOrdersInfiniteQuery,
  usePaymentPlansQuery,
  useWalletSpendingQuery,
} from './payment';
import { useVipStatusQuery } from './vip';

function lastQueryFn<T extends { queryFn: (ctx: QueryFunctionContext) => Promise<unknown> }>(
  mockFn: ReturnType<typeof vi.fn>
) {
  return (mockFn.mock.lastCall![0] as T).queryFn;
}

describe('payment and VIP queue priority scheduling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient).mockResolvedValue({});
  });

  it('keeps payment plans at background priority by default and promotes when requested', async () => {
    usePaymentPlansQuery();
    await lastQueryFn(hooks.query)({} as QueryFunctionContext);
    expect(apiClient).toHaveBeenLastCalledWith('/api/payment/plans', {
      queuePriority: 'background',
    });

    usePaymentPlansQuery({ priority: 'critical' });
    await lastQueryFn(hooks.query)({} as QueryFunctionContext);
    expect(apiClient).toHaveBeenLastCalledWith('/api/payment/plans', {
      queuePriority: 'critical',
    });
  });

  it('keeps vip status at background priority by default and promotes when requested', async () => {
    const signal = new AbortController().signal;
    useVipStatusQuery();
    await lastQueryFn(hooks.query)({ signal } as QueryFunctionContext);
    expect(apiClient).toHaveBeenLastCalledWith('/api/vip/status', {
      signal,
      queuePriority: 'background',
    });

    useVipStatusQuery({ priority: 'critical' });
    await lastQueryFn(hooks.query)({ signal } as QueryFunctionContext);
    expect(apiClient).toHaveBeenLastCalledWith('/api/vip/status', {
      signal,
      queuePriority: 'critical',
    });
  });

  it('promotes orders list and spending requests only when caller opts into critical priority', async () => {
    usePaymentOrdersInfiniteQuery('all', 20);
    await lastQueryFn(hooks.infiniteQuery)({ pageParam: undefined } as QueryFunctionContext);
    expect(apiClient).toHaveBeenLastCalledWith('/api/payment/orders?limit=20', {});

    usePaymentOrdersInfiniteQuery('completed', 20, { priority: 'critical' });
    await lastQueryFn(hooks.infiniteQuery)({ pageParam: 'cur_1' } as QueryFunctionContext);
    expect(apiClient).toHaveBeenLastCalledWith(
      '/api/payment/orders?status=completed&cursor=cur_1&limit=20',
      { queuePriority: 'critical' }
    );

    useWalletSpendingQuery();
    await lastQueryFn(hooks.query)({} as QueryFunctionContext);
    expect(apiClient).toHaveBeenLastCalledWith('/api/wallet/spending', {});

    useWalletSpendingQuery({ priority: 'critical' });
    await lastQueryFn(hooks.query)({} as QueryFunctionContext);
    expect(apiClient).toHaveBeenLastCalledWith('/api/wallet/spending', {
      queuePriority: 'critical',
    });
  });
});
