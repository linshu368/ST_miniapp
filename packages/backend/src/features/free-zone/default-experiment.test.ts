import { describe, expect, it, vi } from 'vitest';
import { EXP_DEFAULT_FREE_ZONE_KEY } from '@miniapp/shared';
import { resolveExperimentDefaultFreeModelId } from './default-experiment.js';

describe('resolveExperimentDefaultFreeModelId (exp_default_free_zone)', () => {
  it('skips experiment resolution when user already has a persisted model selection', async () => {
    const resolver = vi.fn();
    const modelId = await resolveExperimentDefaultFreeModelId(
      'u-1',
      'model-1795058193548-6',
      resolver
    );
    expect(modelId).toBeNull();
    expect(resolver).not.toHaveBeenCalled();
  });

  it('returns configured free-zone model for treatment users with no persisted selection', async () => {
    const resolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_DEFAULT_FREE_ZONE_KEY,
      variant: 'treatment',
      params: { default_free_model_id: 'free-gemini-3-flash-preview' },
      overridden: false,
    });
    const modelId = await resolveExperimentDefaultFreeModelId('u-2', null, resolver);
    expect(modelId).toBe('free-gemini-3-flash-preview');
    expect(resolver).toHaveBeenCalledWith('u-2', EXP_DEFAULT_FREE_ZONE_KEY, expect.anything(), {
      persist: true,
    });
  });

  it('returns null for control variant so paid default remains unchanged', async () => {
    const resolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_DEFAULT_FREE_ZONE_KEY,
      variant: 'control',
      params: {},
      overridden: false,
    });
    expect(await resolveExperimentDefaultFreeModelId('u-3', null, resolver)).toBeNull();
  });

  it('returns null when treatment param is not a free-zone model id or resolver returns null', async () => {
    const nonFree = vi.fn().mockResolvedValue({
      experimentKey: EXP_DEFAULT_FREE_ZONE_KEY,
      variant: 'treatment',
      params: { default_free_model_id: 'model-1795058193548-6' },
      overridden: false,
    });
    expect(await resolveExperimentDefaultFreeModelId('u-4', null, nonFree)).toBeNull();

    const disabled = vi.fn().mockResolvedValue(null);
    expect(await resolveExperimentDefaultFreeModelId('u-5', null, disabled)).toBeNull();
  });
});
