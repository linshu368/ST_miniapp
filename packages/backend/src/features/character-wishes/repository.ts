import { Prisma } from '@prisma/client';
import {
  CharacterWishAllocationDataSchema,
  CharacterWishDetailDataSchema,
  CharacterWishListDataSchema,
  CharacterWishMutationDataSchema,
  CharacterWishResponseDataSchema,
  CharacterWishWithdrawDataSchema,
  type AllocateCharacterWishBounty,
  type CharacterWishQuery,
  type CreateCharacterWish,
} from '@miniapp/shared';
import { callDbFunction } from '../../lib/db.js';
import { resolveCreatorCoverUrl } from '../creator/covers.js';
import { CharacterWishDbError } from './errors.js';

const TIMEOUT_MS = 8_000;

async function call(sql: Prisma.Sql): Promise<unknown> {
  const { data, error } = await callDbFunction<unknown>(sql, AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw new CharacterWishDbError(error);
  return data;
}

/** Server identities only: browser roles cannot invoke these privileged feature RPCs. */
export class CharacterWishRepository {
  async list(userId: string, query: CharacterWishQuery) {
    return CharacterWishListDataSchema.parse(
      await call(Prisma.sql`features.list_character_wishes(
        p_user_id => ${userId}::uuid,
        p_scope => ${query.scope}::text,
        p_sort => ${query.sort}::text,
        p_page => ${query.page}::integer,
        p_page_size => ${query.page_size}::integer,
        p_filter => ${query.filter}::text
      )`)
    );
  }

  async get(userId: string, wishId: string) {
    const detail = CharacterWishDetailDataSchema.parse(
      await call(Prisma.sql`features.read_character_wish(
        p_user_id => ${userId}::uuid,
        p_wish_id => ${wishId}::uuid
      )`)
    );
    detail.cards = await Promise.all(
      detail.cards.map(async (card) => {
        const assetId = card.cover_url?.startsWith('creator-cover:')
          ? card.cover_url.slice('creator-cover:'.length)
          : null;
        // Card authorization happened in the read RPC. A failed image must not hide the wish.
        return assetId
          ? { ...card, cover_url: await resolveCreatorCoverUrl(assetId).catch(() => null) }
          : card;
      })
    );
    return detail;
  }

  private mutate(
    userId: string,
    wishId: string,
    action: 'create' | 'support' | 'withdraw' | 'respond' | 'allocate',
    payload: Record<string, unknown>
  ) {
    return call(Prisma.sql`features.mutate_character_wish(
      p_user_id => ${userId}::uuid,
      p_wish_id => ${wishId}::uuid,
      p_action => ${action}::text,
      p_payload => ${JSON.stringify(payload)}::jsonb
    )`);
  }

  /** 有悬赏时同一事务里从余额扣下托管；余额不够整条不落。 */
  async create(userId: string, input: CreateCharacterWish) {
    return CharacterWishMutationDataSchema.parse(
      await this.mutate(userId, input.id, 'create', {
        body: input.body,
        visibility: input.visibility,
        bounty_credits: input.bounty_credits,
        anonymous: input.anonymous,
      })
    );
  }

  async setSupported(userId: string, wishId: string, supported: boolean) {
    return CharacterWishMutationDataSchema.parse(
      await this.mutate(userId, wishId, 'support', { supported })
    );
  }

  async withdraw(userId: string, wishId: string) {
    return CharacterWishWithdrawDataSchema.parse(await this.mutate(userId, wishId, 'withdraw', {}));
  }

  async linkResponse(input: { userId: string; wishId: string; characterId: string }) {
    return CharacterWishResponseDataSchema.parse(
      await this.mutate(input.userId, input.wishId, 'respond', {
        character_id: input.characterId,
      })
    );
  }

  /** request_id 让超时重试安全：同一请求已结清时直接返回成功。 */
  async allocate(userId: string, wishId: string, input: AllocateCharacterWishBounty) {
    return CharacterWishAllocationDataSchema.parse(
      await this.mutate(userId, wishId, 'allocate', input)
    );
  }
}
