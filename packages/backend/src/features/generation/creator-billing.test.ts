import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  creatorRewardSnapshot,
  getCharacterCreatorOwner,
  readCreatorRewardSnapshot,
} from './creator-billing.js';
import { frozenLlmChargeMetadata } from './text-billing.js';

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock('../../lib/db.js', () => ({ prisma: { characterCreation: { findUnique } } }));
const characterId = '90000000-0000-4000-8000-000000000010';
const creatorId = '90000000-0000-4000-8000-000000000002';

beforeEach(() => {
  vi.clearAllMocks();
  findUnique.mockResolvedValue(null);
});

describe('creator billing identity', () => {
  it('leaves official cards unchanged and uses only durable owner identity', async () => {
    expect(await getCharacterCreatorOwner(null)).toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
    expect(await getCharacterCreatorOwner(characterId)).toBeNull();
    findUnique.mockResolvedValue({ owner_user_id: creatorId });
    expect(await getCharacterCreatorOwner(characterId)).toBe(creatorId);
    expect(findUnique).toHaveBeenLastCalledWith({
      where: { character_id: characterId },
      select: { owner_user_id: true },
    });
  });
  it('does not silently skip rewards or discounts when the schema/database lookup fails', async () => {
    findUnique.mockRejectedValue(Object.assign(new Error('missing relation'), { code: '42P01' }));
    await expect(getCharacterCreatorOwner(characterId)).rejects.toThrow('Unable to resolve');
  });
  it('carries the fixed accepted reward rule unchanged through charge metadata', () => {
    const accepted = creatorRewardSnapshot(characterId, creatorId);
    const recovered = readCreatorRewardSnapshot(JSON.parse(JSON.stringify(accepted)));
    expect(recovered).toEqual({
      character_id: characterId,
      creator_user_id: creatorId,
      rate: 0.4,
      wallet: 'bonus',
      policy_version: 1,
    });
    expect(
      frozenLlmChargeMetadata({
        fixed_deduction: 0,
        fixed_deduction_category: 'free_quota',
        creator_reward: recovered,
      }).creator_reward
    ).toEqual(accepted);
    expect(readCreatorRewardSnapshot(undefined)).toBeUndefined();
  });
  it('fails closed instead of silently dropping malformed frozen money facts', () => {
    const accepted = creatorRewardSnapshot(characterId, creatorId);
    expect(() => readCreatorRewardSnapshot({ ...accepted, wallet: 'main' })).toThrow();
    expect(() => readCreatorRewardSnapshot({ ...accepted, rate: 0.9 })).toThrow();
    expect(() => readCreatorRewardSnapshot({ ...accepted, creator_user_id: null })).toThrow();
  });
});
