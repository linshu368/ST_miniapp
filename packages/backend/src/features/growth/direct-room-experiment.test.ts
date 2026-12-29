import { describe, expect, it, vi } from 'vitest';
import { EXP_DIRECT_ROOM_20261229_KEY } from '@miniapp/shared';
import { pickDirectRoomCard, resolveDirectRoom } from './direct-room-experiment.js';

const POOL = [
  '73deb475-142f-415e-8fe7-0c53b64a51b9',
  '62662313-6475-47f5-b30f-229a9995d772',
  '774e928c-ac8d-42d0-9fc2-d1bba6bae301',
];

const treatment = {
  experimentKey: EXP_DIRECT_ROOM_20261229_KEY,
  variant: 'treatment' as const,
  params: { enabled: true, character_ids: POOL },
  overridden: false,
};

describe('resolveDirectRoom (2026-12-29-direct-room)', () => {
  it('does not enroll users who already chatted (0 RPC)', async () => {
    const resolver = vi.fn();
    expect(await resolveDirectRoom('u-1', 3, resolver)).toBeNull();
    expect(resolver).not.toHaveBeenCalled();
  });

  it('enrolls 0-round users with persist and returns null for control', async () => {
    const resolver = vi.fn().mockResolvedValue({
      ...treatment,
      variant: 'control',
      params: { enabled: false },
    });
    expect(await resolveDirectRoom('u-2', 0, resolver)).toBeNull();
    expect(resolver).toHaveBeenCalledWith('u-2', EXP_DIRECT_ROOM_20261229_KEY, expect.anything(), {
      persist: true,
    });
  });

  it('returns a deterministic landing card from the pool for treatment', async () => {
    const resolver = vi.fn().mockResolvedValue(treatment);
    const first = await resolveDirectRoom('u-3', 0, resolver);
    const second = await resolveDirectRoom('u-3', 0, resolver);
    expect(first).toEqual({ character_id: pickDirectRoomCard('u-3', POOL) });
    expect(second).toEqual(first);
    expect(POOL).toContain(first!.character_id);
  });

  it('spreads users across the whole pool', () => {
    const seen = new Set(
      Array.from({ length: 60 }, (_, i) => pickDirectRoomCard(`user-${i}`, POOL))
    );
    expect(seen.size).toBe(POOL.length);
  });

  it('fails open when experiment is off, params are empty, or resolver throws', async () => {
    expect(await resolveDirectRoom('u-4', 0, vi.fn().mockResolvedValue(null))).toBeNull();
    expect(
      await resolveDirectRoom(
        'u-5',
        0,
        vi.fn().mockResolvedValue({ ...treatment, params: { enabled: true } })
      )
    ).toBeNull();
    expect(
      await resolveDirectRoom('u-6', 0, vi.fn().mockRejectedValue(new Error('boom')))
    ).toBeNull();
  });
});
