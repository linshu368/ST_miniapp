import { Prisma } from '@prisma/client';
import { callDbFunction, queryRestShapedRows } from '../../lib/db.js';

const ACCESS_TIMEOUT_MS = 5_000;

/** On shelf: listed and not archived (app_core.character_listings). */
export const listedCharacterWhere: Prisma.CharacterWhereInput = {
  listing: { is: { enabled: true, archived_at: null } },
};

/** Same predicate as SQL can_discover_character; pending edits retain the approved runtime. */
export const discoverableCharacterWhere: Prisma.CharacterWhereInput = {
  ...listedCharacterWhere,
  OR: [
    { creation: { is: null } },
    {
      creation: { is: { state: 'ready', visibility: 'public', approved_revision: { not: null } } },
    },
  ],
};

export async function canUseCharacter(
  userId: string | null,
  characterId: string
): Promise<boolean> {
  const { data, error } = await callDbFunction<boolean>(
    Prisma.sql`app_core.can_use_character(
      p_user_id => ${userId}::uuid,
      p_character_id => ${characterId}::uuid
    )`,
    AbortSignal.timeout(ACCESS_TIMEOUT_MS)
  );
  if (error) throw error;
  return data === true;
}

export async function grantCreatorCharacterAccess(
  userId: string,
  characterId: string
): Promise<void> {
  const { error } = await callDbFunction<null>(
    Prisma.sql`app_core.grant_creator_character_access(
      p_user_id => ${userId}::uuid,
      p_character_id => ${characterId}::uuid
    )`,
    AbortSignal.timeout(ACCESS_TIMEOUT_MS),
    { returnsVoid: true }
  );
  if (error) throw error;
}

export async function requireCreatorCharacterAccess(
  userId: string,
  characterId: string
): Promise<void> {
  const rows = await queryRestShapedRows<{ character_id: string }>(
    Prisma.sql`
      select character_id
      from app_core.character_creations
      where character_id = ${characterId}::uuid
      limit 1
    `,
    AbortSignal.timeout(ACCESS_TIMEOUT_MS)
  );
  // Official cards deliberately retain their old-session behavior after operator unlisting.
  if (rows[0] && !(await canUseCharacter(userId, characterId))) {
    throw Object.assign(new Error('角色已不可用'), { code: 'P0404' });
  }
}
