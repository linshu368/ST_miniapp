import { describe, expect, it, vi } from 'vitest';
import {
  EXP_STAGE4_IN_CHAT_CHECKOUT_20261229_KEY,
  InChatCheckoutExperimentParamsSchema,
} from '@miniapp/shared';
import { resolveInChatCheckoutEnabled } from './in-chat-checkout-experiment.js';

describe('in-chat-checkout-experiment (stage4-2026-12-29-in-chat-checkout)', () => {
  const nowMs = Date.parse('2026-12-29T12:00:00Z');
  const recentCreatedAt = '2026-12-28T12:00:00Z';

  it('fast-paths old accounts (>30d) and malformed timestamps without RPC', async () => {
    const resolver = vi.fn();

    expect(
      await resolveInChatCheckoutEnabled({
        userId: 'u-old',
        createdAt: '2026-11-01T00:00:00Z',
        nowMs,
        resolver,
      })
    ).toBe(false);

    expect(
      await resolveInChatCheckoutEnabled({
        userId: 'u-invalid',
        createdAt: 'not-a-date',
        nowMs,
        resolver,
      })
    ).toBe(false);

    expect(resolver).not.toHaveBeenCalled();
  });

  it('persists symmetrically for control and returns false', async () => {
    const resolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_STAGE4_IN_CHAT_CHECKOUT_20261229_KEY,
      variant: 'control',
      params: { enabled: false },
      overridden: false,
    });

    const enabled = await resolveInChatCheckoutEnabled({
      userId: 'u-ctrl',
      createdAt: recentCreatedAt,
      nowMs,
      resolver,
    });

    expect(enabled).toBe(false);
    expect(resolver).toHaveBeenCalledWith(
      'u-ctrl',
      EXP_STAGE4_IN_CHAT_CHECKOUT_20261229_KEY,
      InChatCheckoutExperimentParamsSchema,
      { persist: true }
    );
  });

  it('returns true for eligible treatment users and fails open on error', async () => {
    const treatmentResolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_STAGE4_IN_CHAT_CHECKOUT_20261229_KEY,
      variant: 'treatment',
      params: { enabled: true },
      overridden: false,
    });

    expect(
      await resolveInChatCheckoutEnabled({
        userId: 'u-trt',
        createdAt: recentCreatedAt,
        nowMs,
        resolver: treatmentResolver,
      })
    ).toBe(true);

    const throwingResolver = vi.fn().mockRejectedValue(new Error('db timeout'));
    expect(
      await resolveInChatCheckoutEnabled({
        userId: 'u-err',
        createdAt: recentCreatedAt,
        nowMs,
        resolver: throwingResolver,
      })
    ).toBe(false);
  });
});
