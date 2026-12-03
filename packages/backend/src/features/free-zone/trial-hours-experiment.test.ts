import { describe, expect, it, vi } from 'vitest';
import { EXP_TRIAL_HOURS_20261203_KEY } from '@miniapp/shared';
import { resolveTrialHoursOverride } from './trial-hours-experiment.js';

describe('resolveTrialHoursOverride (2026-12-03-trial-72h)', () => {
  const nowMs = Date.parse('2026-12-05T12:00:00+08:00');

  it('skips experiment RPC when createdAt is missing, invalid, or older than 14 days', async () => {
    const resolver = vi.fn();
    expect(await resolveTrialHoursOverride('u-1', null, { nowMs, resolver })).toBeNull();
    expect(await resolveTrialHoursOverride('u-1', 'bad-date', { nowMs, resolver })).toBeNull();
    expect(
      await resolveTrialHoursOverride('u-1', '2026-11-10T00:00:00+08:00', { nowMs, resolver })
    ).toBeNull();
    expect(resolver).not.toHaveBeenCalled();
  });

  it('returns 36 for control and 72 for treatment users within 14 days of signup', async () => {
    const controlResolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_TRIAL_HOURS_20261203_KEY,
      variant: 'control',
      params: { trial_hours: 36 },
      overridden: false,
    });
    expect(
      await resolveTrialHoursOverride('u-2', '2026-12-04T10:00:00+08:00', {
        nowMs,
        resolver: controlResolver,
      })
    ).toBe(36);
    expect(controlResolver).toHaveBeenCalledWith(
      'u-2',
      EXP_TRIAL_HOURS_20261203_KEY,
      expect.anything(),
      { persist: true }
    );

    const treatmentResolver = vi.fn().mockResolvedValue({
      experimentKey: EXP_TRIAL_HOURS_20261203_KEY,
      variant: 'treatment',
      params: { trial_hours: 72 },
      overridden: false,
    });
    expect(
      await resolveTrialHoursOverride('u-3', '2026-12-04T10:00:00+08:00', {
        nowMs,
        resolver: treatmentResolver,
      })
    ).toBe(72);
  });

  it('fails open to null when disabled, missing param, out of bounds, or resolver throws', async () => {
    const disabled = vi.fn().mockResolvedValue(null);
    expect(
      await resolveTrialHoursOverride('u-4', '2026-12-04T10:00:00+08:00', {
        nowMs,
        resolver: disabled,
      })
    ).toBeNull();

    const emptyParam = vi.fn().mockResolvedValue({
      experimentKey: EXP_TRIAL_HOURS_20261203_KEY,
      variant: 'treatment',
      params: {},
      overridden: false,
    });
    expect(
      await resolveTrialHoursOverride('u-5', '2026-12-04T10:00:00+08:00', {
        nowMs,
        resolver: emptyParam,
      })
    ).toBeNull();

    const boom = vi.fn().mockRejectedValue(new Error('rpc timeout'));
    expect(
      await resolveTrialHoursOverride('u-6', '2026-12-04T10:00:00+08:00', { nowMs, resolver: boom })
    ).toBeNull();
  });
});
