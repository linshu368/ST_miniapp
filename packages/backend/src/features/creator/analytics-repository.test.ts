import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreatorAnalyticsQuerySchema } from '@miniapp/shared';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  covers: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock('../../lib/db.js', () => ({
  prisma: {
    $transaction: mocks.transaction,
  },
}));

vi.mock('./covers.js', () => ({
  resolvePublicCreatorCoverUrls: mocks.covers,
}));

vi.mock('../../lib/logger.js', () => ({
  createLogger: () => ({
    sys: { warn: mocks.warn, error: mocks.error },
    biz: { info: vi.fn(), warn: vi.fn() },
  }),
}));

import { clearCreatorAnalyticsCache, getCreatorAnalytics } from './analytics-repository.js';

const OWNER = '75000000-0000-4000-8000-000000000001';
const CARD = '75000000-0000-4000-8000-000000000011';

function rewardsRow(total = 1) {
  return [
    {
      allowed: true,
      data: {
        section: 'rewards',
        as_of: '2026-12-21T06:00:00.000Z',
        page: 1,
        page_size: 4,
        total,
        items: [],
      },
    },
  ];
}

function mockTx(handler: () => Promise<unknown>) {
  mocks.transaction.mockImplementationOnce(async (fn: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      $executeRaw: vi.fn(async () => 0),
      $queryRaw: vi.fn(handler),
    };
    return fn(tx);
  });
}

describe('getCreatorAnalytics cache, single-flight, stale fallback and logging', () => {
  beforeEach(() => {
    clearCreatorAnalyticsCache();
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T06:00:00.000Z'));
    mocks.covers.mockResolvedValue(new Map());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('serves fresh cache hits and merges concurrent requests via single-flight', async () => {
    let resolveTx!: (value: unknown) => void;
    mocks.transaction.mockImplementationOnce(() => new Promise((resolve) => (resolveTx = resolve)));

    const query = CreatorAnalyticsQuerySchema.parse({ section: 'rewards', period: '7d' });
    const p1 = getCreatorAnalytics(OWNER, query);
    const p2 = getCreatorAnalytics(OWNER, query);
    expect(mocks.transaction).toHaveBeenCalledOnce();

    resolveTx(rewardsRow(3));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toMatchObject({ section: 'rewards', total: 3 });
    expect(r2).toMatchObject({ section: 'rewards', total: 3 });

    const r3 = await getCreatorAnalytics(OWNER, query);
    expect(r3).toMatchObject({ section: 'rewards', total: 3 });
    expect(mocks.transaction).toHaveBeenCalledOnce();
  });

  it('serves stale cache immediately via SWR within 5min and logs warn when background refresh fails', async () => {
    const query = CreatorAnalyticsQuerySchema.parse({ section: 'rewards', period: '7d' });
    mockTx(async () => rewardsRow(7));
    const first = await getCreatorAnalytics(OWNER, query);
    expect(first).toMatchObject({ total: 7 });

    // Advance past fresh TTL (30s) but inside stale TTL (5min)
    vi.advanceTimersByTime(60_000);
    const timeoutErr = new Error('canceling statement due to statement timeout');
    mockTx(async () => {
      throw timeoutErr;
    });

    const stale = await getCreatorAnalytics(OWNER, query);
    expect(stale).toMatchObject({ total: 7 });
    // Flush background SWR refresh microtasks
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        err: timeoutErr,
        event: 'creator.analytics.query_failed',
        section: 'rewards',
        period: '7d',
        hasCharacterFilter: false,
        servedStale: true,
      }),
      'Creator analytics query failed; serving stale cache'
    );
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('refreshes cache in background via SWR on all-character views without blocking caller', async () => {
    const query = CreatorAnalyticsQuerySchema.parse({ section: 'rewards', period: '7d' });
    mockTx(async () => rewardsRow(7));
    expect(await getCreatorAnalytics(OWNER, query)).toMatchObject({ total: 7 });

    vi.advanceTimersByTime(60_000);
    let resolveBg!: (value: unknown) => void;
    mocks.transaction.mockImplementationOnce(() => new Promise((resolve) => (resolveBg = resolve)));

    // Immediate stale return while background refresh is still pending
    const immediate = await getCreatorAnalytics(OWNER, query);
    expect(immediate).toMatchObject({ total: 7 });
    // Second concurrent call during SWR refresh reuses single-flight and still returns stale immediately
    expect(await getCreatorAnalytics(OWNER, query)).toMatchObject({ total: 7 });
    expect(mocks.transaction).toHaveBeenCalledTimes(2);

    resolveBg(rewardsRow(11));
    await Promise.resolve();
    await Promise.resolve();

    // Subsequent call sees refreshed value from fresh cache without another DB hit
    expect(await getCreatorAnalytics(OWNER, query)).toMatchObject({ total: 11 });
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
  });

  it('throws and logs error when stale window expired or cold miss, and cleans inflight lock', async () => {
    const query = CreatorAnalyticsQuerySchema.parse({ section: 'rewards', period: '7d' });
    mockTx(async () => rewardsRow(2));
    await getCreatorAnalytics(OWNER, query);

    // Advance past stale TTL (5min)
    vi.advanceTimersByTime(6 * 60_000);
    const dbErr = new Error('connection timeout');
    mockTx(async () => {
      throw dbErr;
    });

    await expect(getCreatorAnalytics(OWNER, query)).rejects.toThrow('connection timeout');
    expect(mocks.error).toHaveBeenCalledWith(
      expect.objectContaining({
        err: dbErr,
        event: 'creator.analytics.query_failed',
        servedStale: false,
      }),
      'Creator analytics query failed'
    );

    // Next attempt after failure must execute cleanly (inflight lock released)
    mockTx(async () => rewardsRow(5));
    const recovered = await getCreatorAnalytics(OWNER, query);
    expect(recovered).toMatchObject({ total: 5 });
    expect(mocks.transaction).toHaveBeenCalledTimes(3);
  });

  it('never serves stale cache on NOT_FOUND ownership denial', async () => {
    const query = CreatorAnalyticsQuerySchema.parse({
      section: 'rewards',
      period: '7d',
      character_id: CARD,
    });
    mockTx(async () => rewardsRow(1));
    await getCreatorAnalytics(OWNER, query);

    vi.advanceTimersByTime(60_000);
    mockTx(async () => [{ allowed: false, data: {} }]);

    await expect(getCreatorAnalytics(OWNER, query)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(mocks.warn).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it('logs creator.analytics.query_slow when execution exceeds 500ms', async () => {
    const query = CreatorAnalyticsQuerySchema.parse({ section: 'characters', period: '7d' });
    mockTx(async () => {
      vi.advanceTimersByTime(620);
      return [
        {
          allowed: true,
          data: {
            section: 'characters',
            as_of: '2026-12-21T06:00:00.000Z',
            page: 1,
            page_size: 4,
            total: 0,
            items: [],
          },
        },
      ];
    });

    await getCreatorAnalytics(OWNER, query);
    expect(mocks.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'creator.analytics.query_slow',
        section: 'characters',
        period: '7d',
        hasCharacterFilter: false,
        cacheState: 'miss',
      }),
      'Creator analytics query slow'
    );
  });
});
