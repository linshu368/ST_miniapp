import { untilAborted } from '../../../lib/abort.js';
import { prisma } from '../../../lib/db.js';
import type { CreatorRewardSnapshot } from '../../../infrastructure/repositories/ConversationHistoryRepository.js';

export interface CharacterCreator {
  ownerUserId: string;
  /**
   * 在大厅能看到：与 discoverableCharacterWhere / SQL can_discover_character 同口径。
   * 作者自用折扣只给这种卡；公开卡更新待审时大厅仍挂旧版，照样算。
   */
  discoverable: boolean;
}

/** 作者身份本身与公开、审核状态无关（创作奖励照常按作者算）；只有自用折扣看 discoverable。 */
export async function getCharacterCreator(
  characterId: string | null
): Promise<CharacterCreator | null> {
  if (!characterId) return null;
  // 每轮付费对话的计费准备都要读：走直连，不受 Cloudflare 链路劣化影响（见 lib/db.ts）。
  const data = await untilAborted(
    prisma.characterCreation.findUnique({
      where: { character_id: characterId },
      select: {
        owner_user_id: true,
        state: true,
        visibility: true,
        approved_revision: true,
        character: { select: { listing: { select: { enabled: true, archived_at: true } } } },
      },
    }),
    AbortSignal.timeout(5_000)
  ).catch((error: unknown) => {
    throw new Error('Unable to resolve character creator', { cause: error });
  });
  if (!data) return null;
  const listing = data.character.listing;
  return {
    ownerUserId: data.owner_user_id,
    discoverable:
      data.state === 'ready' &&
      data.visibility === 'public' &&
      data.approved_revision !== null &&
      listing?.enabled === true &&
      listing.archived_at === null,
  };
}

/** Author identity is independent of publication/review state. Missing schema is an error. */
export async function getCharacterCreatorOwner(characterId: string | null): Promise<string | null> {
  return (await getCharacterCreator(characterId))?.ownerUserId ?? null;
}

/** 作者自用折扣：本人用自己的卡，且这张卡在大厅公开。私密卡不给（VIP 折扣照常）。 */
export function isCreatorSelfDiscount(
  creator: CharacterCreator | null,
  payerUserId: string
): boolean {
  return creator !== null && creator.ownerUserId === payerUserId && creator.discoverable;
}

export function creatorRewardSnapshot(
  characterId: string | null,
  creatorUserId: string | null
): CreatorRewardSnapshot | undefined {
  if (!characterId || !creatorUserId) return undefined;
  return {
    character_id: characterId,
    creator_user_id: creatorUserId,
    rate: 0.4,
    wallet: 'bonus',
    policy_version: 1,
  };
}

/** Invalid persisted money facts must not silently turn a creator round into an official one. */
export function readCreatorRewardSnapshot(value: unknown): CreatorRewardSnapshot | undefined {
  if (value === undefined) return undefined;
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (
      typeof row.character_id === 'string' &&
      uuid.test(row.character_id) &&
      typeof row.creator_user_id === 'string' &&
      uuid.test(row.creator_user_id) &&
      row.rate === 0.4 &&
      row.wallet === 'bonus' &&
      row.policy_version === 1
    ) {
      return creatorRewardSnapshot(row.character_id, row.creator_user_id);
    }
  }
  throw new Error('Invalid frozen creator reward snapshot');
}
