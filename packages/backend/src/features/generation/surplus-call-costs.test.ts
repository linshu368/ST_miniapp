import { describe, expect, it, vi } from 'vitest';
import { fetchSurplusRequestRecord } from './surplus-call-costs.js';

const options = (fetchImpl: typeof fetch) => ({
  fetchImpl,
  baseUrl: 'https://surplus.example/v1/',
  apiKey: 'fixture-only',
});

describe('fetchSurplusRequestRecord', () => {
  it('reads the buyer cost as dollars and the upstream provider', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        data: { id: 'request-1', provider_name: 'mistral', usage: { buyer_cost_micro: '3271' } },
      })
    );
    await expect(
      fetchSurplusRequestRecord('request-1', options(fetchImpl as unknown as typeof fetch))
    ).resolves.toEqual({ usd: '0.003271', providerName: 'mistral' });
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://surplus.example/v1/requests/request-1',
      expect.objectContaining({ method: 'GET', redirect: 'error' })
    );
  });

  it.each([
    ['a 404', async () => new Response(null, { status: 404 })],
    ['another request’s record', async () => Response.json({ data: { id: 'request-2' } })],
    [
      'a network failure',
      async () => {
        throw new TypeError('fetch failed');
      },
    ],
  ])('returns null for %s', async (_label, impl) => {
    await expect(
      fetchSurplusRequestRecord('request-1', options(vi.fn(impl) as unknown as typeof fetch))
    ).resolves.toBeNull();
  });

  it('keeps the provider of a record that has no cost yet', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ data: { id: 'request-1', provider: 'deepseek', usage: {} } })
    );
    await expect(
      fetchSurplusRequestRecord('request-1', options(fetchImpl as unknown as typeof fetch))
    ).resolves.toEqual({ usd: null, providerName: 'deepseek' });
  });

  it('never sends a malformed request id', async () => {
    const fetchImpl = vi.fn();
    await expect(
      fetchSurplusRequestRecord('../admin', options(fetchImpl as unknown as typeof fetch))
    ).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
