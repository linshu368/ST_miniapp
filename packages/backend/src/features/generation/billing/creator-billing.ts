import { Prisma } from '@prisma/client';
import { queryRestShapedRows } from '../../../lib/db.js';
import { isOfficialCreator } from '../../creator/official.js';
import type {
  ContinuationShareRewardSnapshot,
  CreatorRewardSnapshot,
} from '../../../infrastructure/repositories/ConversationHistoryRepository.js';

export interface CharacterCreator {
  ownerUserId: string;
  /**
   * 在大厅能看到：与 discoverableCharacterWhere / SQL can_discover_character 同口径。
   * 作者自用折扣只给这种卡；公开卡更新待审时大厅仍挂旧版，照样算。
   */
  discoverable: boolean;
  /** 40% 记在哪张卡上：普通卡是它自己，续章是底卡。 */
  rewardCharacterId: string;
}

/** 续章的分享者（15%）。分享者注销后为 null。 */
export interface ContinuationSharer {
  continuationCharacterId: string;
  sharerUserId: string;
}

export interface CharacterBillingParties {
  creator: CharacterCreator | null;
  sharer: ContinuationSharer | null;
}

interface PartiesRow {
  continuation_base_id: string | null;
  sharer_user_id: string | null;
  creation_character_id: string | null;
  owner_user_id: string | null;
  state: string | null;
  visibility: string | null;
  approved_revision: number | null;
  listing_enabled: boolean | null;
  listing_archived_at: string | null;
}

/**
 * 这张卡的分成方：作者（40%）与续章分享者（15%）。续章的作者是底卡作者。
 * 作者身份本身与公开、审核状态无关（创作奖励照常按作者算）；只有自用折扣看 discoverable。
 */
export async function getCharacterBillingParties(
  characterId: string | null
): Promise<CharacterBillingParties> {
  if (!characterId) return { creator: null, sharer: null };
  // 每轮付费对话的计费准备都要读：走直连，一条查询带出续章与底卡的创作行（见 lib/db.ts）。
  const rows = await queryRestShapedRows<PartiesRow>(
    Prisma.sql`select cc.base_character_id as continuation_base_id, cc.sharer_user_id,
        cr.character_id as creation_character_id, cr.owner_user_id, cr.state, cr.visibility,
        cr.approved_revision, l.enabled as listing_enabled, l.archived_at as listing_archived_at
      from (select ${characterId}::uuid as id) as card
      left join app_core.character_continuations cc on cc.character_id = card.id
      left join app_core.character_creations cr on cr.character_id = coalesce(cc.base_character_id, card.id)
      left join app_core.character_listings l on l.character_id = cr.character_id`,
    AbortSignal.timeout(5_000)
  ).catch((error: unknown) => {
    throw new Error('Unable to resolve character creator', { cause: error });
  });
  const row = rows[0];
  if (!row) return { creator: null, sharer: null };
  const creator: CharacterCreator | null =
    row.creation_character_id && row.owner_user_id && !isOfficialCreator(row.owner_user_id)
      ? {
          ownerUserId: row.owner_user_id,
          discoverable:
            row.state === 'ready' &&
            row.visibility === 'public' &&
            row.approved_revision !== null &&
            row.listing_enabled === true &&
            row.listing_archived_at === null,
          rewardCharacterId: row.creation_character_id,
        }
      : null;
  const sharer: ContinuationSharer | null =
    row.continuation_base_id && row.sharer_user_id
      ? { continuationCharacterId: characterId, sharerUserId: row.sharer_user_id }
      : null;
  return { creator, sharer };
}

export async function getCharacterCreator(
  characterId: string | null
): Promise<CharacterCreator | null> {
  return (await getCharacterBillingParties(characterId)).creator;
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Invalid persisted money facts must not silently turn a creator round into an official one. */
export function readCreatorRewardSnapshot(value: unknown): CreatorRewardSnapshot | undefined {
  if (value === undefined) return undefined;
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    if (
      typeof row.character_id === 'string' &&
      UUID.test(row.character_id) &&
      typeof row.creator_user_id === 'string' &&
      UUID.test(row.creator_user_id) &&
      row.rate === 0.4 &&
      row.wallet === 'bonus' &&
      row.policy_version === 1
    ) {
      return creatorRewardSnapshot(row.character_id, row.creator_user_id);
    }
  }
  throw new Error('Invalid frozen creator reward snapshot');
}

/** 付款人自己就是分享者（接自己的续章）时不发 15%，不写这个键。 */
export function continuationShareRewardSnapshot(
  sharer: ContinuationSharer | null,
  payerUserId: string
): ContinuationShareRewardSnapshot | undefined {
  if (!sharer || sharer.sharerUserId === payerUserId) return undefined;
  return {
    character_id: sharer.continuationCharacterId,
    sharer_user_id: sharer.sharerUserId,
    rate: 0.15,
    policy_version: 1,
  };
}

/** 同 readCreatorRewardSnapshot：冻结的钱的规则格式不对就抛错，不能悄悄变成不发。 */
export function readContinuationShareRewardSnapshot(
  value: unknown
): ContinuationShareRewardSnapshot | undefined {
  if (value === undefined) return undefined;
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    if (
      typeof row.character_id === 'string' &&
      UUID.test(row.character_id) &&
      typeof row.sharer_user_id === 'string' &&
      UUID.test(row.sharer_user_id) &&
      row.rate === 0.15 &&
      row.policy_version === 1
    ) {
      return {
        character_id: row.character_id,
        sharer_user_id: row.sharer_user_id,
        rate: 0.15,
        policy_version: 1,
      };
    }
  }
  throw new Error('Invalid frozen continuation share reward snapshot');
}
