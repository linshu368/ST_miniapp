import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FREE_ZONE_MODEL_ID, EXP_STAGE2_FREE_GEMINI_20261231_KEY } from '@miniapp/shared';
import { resolveDefaultFreeModelId } from './default-experiment.js';

describe('resolveDefaultFreeModelId (stage2-2026-12-31-free-gemini)', () => {
  it('skips experiment resolution when user already has a persisted model selection', async () => {
    const resolver = vi.fn();
    const modelId = await resolveDefaultFreeModelId('u-1', 'model-1795058193548-6', true, resolver);
    expect(modelId).toBeNull();
    expect(resolver).not.toHaveBeenCalled();
  });

  it('skips experiment resolution when free zone is not open for this user', async () => {
    const resolver = vi.fn();
    const modelId = await resolveDefaultFreeModelId('u-2', null, false, resolver);
    expect(modelId).toBeNull();
    expect(resolver).not.toHaveBeenCalled();
  });

  it('returns Gemini 3 Flash Preview for control users', async () => {
    const resolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_STAGE2_FREE_GEMINI_20261231_KEY,
      variant: 'control',
      params: { default_free_model_id: 'free-gemini-3-flash-preview' },
      overridden: false,
    });
    const modelId = await resolveDefaultFreeModelId('u-3', null, true, resolver);
    expect(modelId).toBe('free-gemini-3-flash-preview');
    expect(resolver).toHaveBeenCalledWith(
      'u-3',
      EXP_STAGE2_FREE_GEMINI_20261231_KEY,
      expect.anything(),
      { persist: true }
    );
  });

  it('returns Gemini 3.1 Flash for treatment users', async () => {
    const resolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_STAGE2_FREE_GEMINI_20261231_KEY,
      variant: 'treatment',
      params: { default_free_model_id: 'free-gemini-3-1-flash-lite' },
      overridden: false,
    });
    const modelId = await resolveDefaultFreeModelId('u-4', null, true, resolver);
    expect(modelId).toBe('free-gemini-3-1-flash-lite');
  });

  it('falls back to baseline free-zone model when experiment is disabled or returns null', async () => {
    const disabled = vi.fn().mockResolvedValue(null);
    expect(await resolveDefaultFreeModelId('u-5', null, true, disabled)).toBe(
      DEFAULT_FREE_ZONE_MODEL_ID
    );
  });

  it('falls back to baseline free-zone model when configured param is not a free-zone model id', async () => {
    const nonFree = vi.fn().mockResolvedValue({
      experimentKey: EXP_STAGE2_FREE_GEMINI_20261231_KEY,
      variant: 'treatment',
      params: { default_free_model_id: 'model-1795058193548-6' },
      overridden: false,
    });
    expect(await resolveDefaultFreeModelId('u-6', null, true, nonFree)).toBe(
      DEFAULT_FREE_ZONE_MODEL_ID
    );
  });
});
