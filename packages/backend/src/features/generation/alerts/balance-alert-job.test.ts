import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AlertEvaluationSchema, type AlertEvaluation } from '@miniapp/shared';
import {
  BALANCE_ALERT_THRESHOLD_USD,
  createBalanceEvaluation,
  runBalanceCheck,
  type BalanceAlertDeps,
} from './balance-alert-job.js';
import { fetchOpenRouterBalance } from '../providers/openrouter-credits.js';

function makeDeps(overrides: Partial<BalanceAlertDeps> = {}) {
  const published: AlertEvaluation[] = [];
  const publish = vi.fn(async (input: unknown) => {
    published.push(AlertEvaluationSchema.parse(input));
    return { kind: 'accepted' } as const;
  });
  const log = { biz: { info: vi.fn() }, sys: { warn: vi.fn() } };
  const deps: BalanceAlertDeps = {
    fetchBalance: async () => ({ ok: true, balanceUsd: 100 }),
    publisher: { publish },
    log: log as never,
    now: () => Date.parse('2026-12-01T02:00:00Z'),
    environment: () => 'production',
    ...overrides,
  };
  return { deps, published, publish, log };
}

describe('runBalanceCheck', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    [20.01, 'healthy'],
    [20, 'firing'],
    [19.99, 'firing'],
    [0.36, 'firing'],
  ] as const)('balance $%s publishes %s', async (balanceUsd, state) => {
    const { deps, published } = makeDeps({ fetchBalance: async () => ({ ok: true, balanceUsd }) });
    await runBalanceCheck(deps);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({
      state,
      severity: 'P0',
      fingerprint: 'production:generation:openrouter:balance_low',
    });
  });

  it('skips the round without publishing when the balance query fails', async () => {
    const { deps, publish, log } = makeDeps({
      fetchBalance: async () => ({ ok: false, reason: 'http_error', httpStatus: 500 }),
    });
    await runBalanceCheck(deps);
    expect(publish).not.toHaveBeenCalled();
    expect(log.sys.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'llm.balance_alert.fetch_failed', reason: 'http_error' }),
      expect.any(String)
    );
  });

  it('does not throw when publishing fails or throws', async () => {
    const failed = makeDeps();
    failed.publish.mockResolvedValueOnce({ kind: 'failed', reason: 'persistence_failed' } as never);
    await expect(runBalanceCheck(failed.deps)).resolves.toBeUndefined();
    expect(failed.log.sys.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'llm.balance_alert.publish_failed' }),
      expect.any(String)
    );

    const thrown = makeDeps();
    thrown.publish.mockRejectedValueOnce(new Error('db down'));
    await expect(runBalanceCheck(thrown.deps)).resolves.toBeUndefined();
  });

  it('skips a round that starts while the previous one is still running', async () => {
    let release!: () => void;
    const first = makeDeps({
      fetchBalance: () =>
        new Promise((resolve) => {
          release = () => resolve({ ok: true, balanceUsd: 5 });
        }),
    });
    const second = makeDeps();
    const running = runBalanceCheck(first.deps);
    await runBalanceCheck(second.deps);
    expect(second.publish).not.toHaveBeenCalled();
    release();
    await running;
    expect(first.publish).toHaveBeenCalledTimes(1);
  });
});

describe('createBalanceEvaluation', () => {
  it('keeps the threshold and shows balance without leaking anything else', () => {
    const evaluation = createBalanceEvaluation({
      balanceUsd: 0.364,
      now: new Date('2026-12-01T02:00:00Z'),
      environment: 'production',
    });
    expect(BALANCE_ALERT_THRESHOLD_USD).toBe(20);
    expect(evaluation.summary).toContain('$0.36');
    expect(evaluation.metrics).toEqual([
      { name: 'balance_usd', value: 0.36 },
      { name: 'threshold_usd', value: 20 },
    ]);
  });
});

describe('fetchOpenRouterBalance', () => {
  const respond = (body: unknown, status = 200) =>
    vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
      );

  it('returns remaining credits', async () => {
    respond({ data: { total_credits: 300, total_usage: 299.5 } });
    expect(await fetchOpenRouterBalance('k')).toEqual({ ok: true, balanceUsd: 0.5 });
  });

  it('returns no_key without calling the network', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    spy.mockClear();
    expect(await fetchOpenRouterBalance('')).toEqual({ ok: false, reason: 'no_key' });
    expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    [{ ok: false, reason: 'http_error', httpStatus: 401 }, () => respond({}, 401)],
    [{ ok: false, reason: 'bad_response' }, () => respond('not json')],
    [{ ok: false, reason: 'bad_response' }, () => respond({ data: { total_credits: 1 } })],
  ] as const)('maps bad upstream to %j', async (expected, setup) => {
    setup();
    expect(await fetchOpenRouterBalance('k')).toEqual(expected);
  });

  it('maps network errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('boom'));
    expect(await fetchOpenRouterBalance('k')).toEqual({ ok: false, reason: 'network' });
  });
});
