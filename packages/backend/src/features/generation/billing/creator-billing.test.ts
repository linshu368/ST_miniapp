import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  creatorRewardSnapshot,
  getCharacterCreator,
  getCharacterCreatorOwner,
  isCreatorSelfDiscount,
  readCreatorRewardSnapshot,
} from './creator-billing.js';
import { frozenLlmChargeMetadata } from './text-billing.js';

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock('../../../lib/db.js', () => ({ prisma: { characterCreation: { findUnique } } }));
const characterId = '90000000-0000-4000-8000-000000000010';
const creatorId = '90000000-0000-4000-8000-000000000002';

function row(
  patch: {
    state?: string;
    visibility?: string;
    approved_revision?: number | null;
    listing?: { enabled: boolean; archived_at: Date | null } | null;
  } = {}
) {
  return {
    owner_user_id: creatorId,
    state: patch.state ?? 'ready',
    visibility: patch.visibility ?? 'public',
    approved_revision: patch.approved_revision === undefined ? 1 : patch.approved_revision,
    character: {
      listing: patch.listing === undefined ? { enabled: true, archived_at: null } : patch.listing,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  findUnique.mockResolvedValue(null);
});

describe('creator billing identity', () => {
  it('leaves official cards unchanged and uses only durable owner identity', async () => {
    expect(await getCharacterCreatorOwner(null)).toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
    expect(await getCharacterCreatorOwner(characterId)).toBeNull();
    findUnique.mockResolvedValue(row({ visibility: 'private', approved_revision: null }));
    expect(await getCharacterCreatorOwner(characterId)).toBe(creatorId);
    expect(findUnique).toHaveBeenLastCalledWith({
      where: { character_id: characterId },
      select: {
        owner_user_id: true,
        state: true,
        visibility: true,
        approved_revision: true,
        character: { select: { listing: { select: { enabled: true, archived_at: true } } } },
      },
    });
  });
  it.each([
    ['public, approved and listed', {}, true],
    ['public update pending review keeps the approved runtime', { approved_revision: 2 }, true],
    ['private', { visibility: 'private' }, false],
    ['public but never approved', { approved_revision: null }, false],
    ['not ready', { state: 'draft' }, false],
    ['taken off the shelf', { listing: { enabled: false, archived_at: null } }, false],
    ['archived', { listing: { enabled: true, archived_at: new Date() } }, false],
    ['no listing row', { listing: null }, false],
  ] as const)(
    'self discount only for cards visible in the lobby: %s',
    async (_, patch, expected) => {
      findUnique.mockResolvedValue(row(patch));
      const creator = await getCharacterCreator(characterId);
      expect(creator?.discoverable).toBe(expected);
      expect(isCreatorSelfDiscount(creator, creatorId)).toBe(expected);
      expect(isCreatorSelfDiscount(creator, '90000000-0000-4000-8000-000000000003')).toBe(false);
    }
  );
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
