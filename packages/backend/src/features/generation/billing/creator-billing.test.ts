import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  continuationShareRewardSnapshot,
  creatorRewardSnapshot,
  getCharacterBillingParties,
  getCharacterCreator,
  getCharacterCreatorOwner,
  isCreatorSelfDiscount,
  readContinuationShareRewardSnapshot,
  readCreatorRewardSnapshot,
} from './creator-billing.js';
import { officialCreatorId } from '../../creator/official.js';
import { frozenLlmChargeMetadata } from './text-billing.js';

const { queryRestShapedRows } = vi.hoisted(() => ({ queryRestShapedRows: vi.fn() }));
vi.mock('../../../lib/db.js', () => ({ queryRestShapedRows }));
const characterId = '90000000-0000-4000-8000-000000000010';
const continuationId = '90000000-0000-4000-8000-000000000020';
const creatorId = '90000000-0000-4000-8000-000000000002';
const sharerId = '90000000-0000-4000-8000-000000000004';

const OFFICIAL = {
  continuation_base_id: null,
  sharer_user_id: null,
  creation_character_id: null,
  owner_user_id: null,
  state: null,
  visibility: null,
  approved_revision: null,
  listing_enabled: null,
  listing_archived_at: null,
};

function row(
  patch: {
    state?: string;
    visibility?: string;
    approved_revision?: number | null;
    listing?: { enabled: boolean; archived_at: string | null } | null;
  } = {}
) {
  const listing =
    patch.listing === undefined ? { enabled: true, archived_at: null } : patch.listing;
  return {
    ...OFFICIAL,
    creation_character_id: characterId,
    owner_user_id: creatorId,
    state: patch.state ?? 'ready',
    visibility: patch.visibility ?? 'public',
    approved_revision: patch.approved_revision === undefined ? 1 : patch.approved_revision,
    listing_enabled: listing?.enabled ?? null,
    listing_archived_at: listing?.archived_at ?? null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  queryRestShapedRows.mockResolvedValue([OFFICIAL]);
});

describe('creator billing identity', () => {
  it('leaves official cards unchanged and uses only durable owner identity', async () => {
    expect(await getCharacterCreatorOwner(null)).toBeNull();
    expect(queryRestShapedRows).not.toHaveBeenCalled();
    expect(await getCharacterCreatorOwner(characterId)).toBeNull();
    queryRestShapedRows.mockResolvedValue([
      row({ visibility: 'private', approved_revision: null }),
    ]);
    expect(await getCharacterCreatorOwner(characterId)).toBe(creatorId);
    expect(queryRestShapedRows.mock.calls.at(-1)?.[0].values).toEqual([characterId]);
  });
  it.each([
    ['public, approved and listed', {}, true],
    ['public update pending review keeps the approved runtime', { approved_revision: 2 }, true],
    ['private', { visibility: 'private' }, false],
    ['public but never approved', { approved_revision: null }, false],
    ['not ready', { state: 'draft' }, false],
    ['taken off the shelf', { listing: { enabled: false, archived_at: null } }, false],
    ['archived', { listing: { enabled: true, archived_at: '2026-12-01T00:00:00Z' } }, false],
    ['no listing row', { listing: null }, false],
  ] as const)(
    'self discount only for cards visible in the lobby: %s',
    async (_, patch, expected) => {
      queryRestShapedRows.mockResolvedValue([row(patch)]);
      const creator = await getCharacterCreator(characterId);
      expect(creator?.discoverable).toBe(expected);
      expect(isCreatorSelfDiscount(creator, creatorId)).toBe(expected);
      expect(isCreatorSelfDiscount(creator, '90000000-0000-4000-8000-000000000003')).toBe(false);
    }
  );
  it('官方发布的大世界卡没有作者分成', async () => {
    queryRestShapedRows.mockResolvedValue([{ ...row(), owner_user_id: officialCreatorId() }]);
    expect(await getCharacterCreator(characterId)).toBeNull();
  });

  it('does not silently skip rewards or discounts when the schema/database lookup fails', async () => {
    queryRestShapedRows.mockRejectedValue(
      Object.assign(new Error('missing relation'), { code: '42P01' })
    );
    await expect(getCharacterCreatorOwner(characterId)).rejects.toThrow('Unable to resolve');
  });
  it('a continuation pays 40% on the base card to its creator and 15% to the sharer', async () => {
    queryRestShapedRows.mockResolvedValue([
      { ...row(), continuation_base_id: characterId, sharer_user_id: sharerId },
    ]);
    const parties = await getCharacterBillingParties(continuationId);
    expect(parties.creator).toEqual({
      ownerUserId: creatorId,
      discoverable: true,
      rewardCharacterId: characterId,
    });
    expect(parties.sharer).toEqual({
      continuationCharacterId: continuationId,
      sharerUserId: sharerId,
    });
  });
  it('a continuation of an official card only pays the sharer; a deleted sharer pays no one', async () => {
    queryRestShapedRows.mockResolvedValue([
      { ...OFFICIAL, continuation_base_id: characterId, sharer_user_id: sharerId },
    ]);
    expect(await getCharacterBillingParties(continuationId)).toEqual({
      creator: null,
      sharer: { continuationCharacterId: continuationId, sharerUserId: sharerId },
    });
    queryRestShapedRows.mockResolvedValue([{ ...OFFICIAL, continuation_base_id: characterId }]);
    expect((await getCharacterBillingParties(continuationId)).sharer).toBeNull();
  });
  it('no 15% when the sharer plays their own continuation; the frozen rule round-trips strictly', () => {
    const sharer = { continuationCharacterId: continuationId, sharerUserId: sharerId };
    expect(continuationShareRewardSnapshot(sharer, sharerId)).toBeUndefined();
    expect(continuationShareRewardSnapshot(null, creatorId)).toBeUndefined();
    const accepted = continuationShareRewardSnapshot(sharer, creatorId);
    expect(accepted).toEqual({
      character_id: continuationId,
      sharer_user_id: sharerId,
      rate: 0.15,
      policy_version: 1,
    });
    expect(readContinuationShareRewardSnapshot(JSON.parse(JSON.stringify(accepted)))).toEqual(
      accepted
    );
    expect(readContinuationShareRewardSnapshot(undefined)).toBeUndefined();
    expect(() => readContinuationShareRewardSnapshot({ ...accepted, rate: 0.4 })).toThrow();
    expect(() =>
      readContinuationShareRewardSnapshot({ ...accepted, sharer_user_id: null })
    ).toThrow();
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
