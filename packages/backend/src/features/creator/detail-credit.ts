import { Prisma } from '@prisma/client';
import type { CharacterDetail } from '@miniapp/shared';
import type { FastifyBaseLogger } from 'fastify';
import { prisma } from '../../lib/db.js';
import { cardFormatMark } from '../advanced-card/card-format.js';
import { isOfficialCreator } from './official.js';
import { publicAuthorName, publicCreatorIdSql } from './public-author.js';

/** Detail-only credit (author and card type): do not fan author-profile lookups out over the lobby list. */
export async function resolveCharacterDetailCredit(
  characterId: string,
  originalCreator: string,
  viewerId: string | null,
  log: FastifyBaseLogger
): Promise<
  Pick<CharacterDetail, 'author_name' | 'public_creator_id' | 'is_owner' | 'card_format'>
> {
  try {
    const [profile] = await prisma.$queryRaw<
      Array<{
        owner_user_id?: string | null;
        display_name: string | null;
        tg_first_name: string | null;
        public_creator_id: string | null;
        card_format?: string;
      }>
    >`
      SELECT creation.owner_user_id::text AS owner_user_id, settings.display_name, settings.tg_first_name,
        creation.card_format, CASE WHEN EXISTS (
          SELECT 1 FROM app_core.character_creations work
          JOIN app_core.characters card ON card.id = work.character_id
          WHERE work.owner_user_id = creation.owner_user_id AND NOT card.is_test
            AND app_core.can_discover_character(card.id)
        ) THEN ${publicCreatorIdSql(Prisma.sql`creation.owner_user_id`)} END AS public_creator_id
      FROM app_core.character_creations creation
      LEFT JOIN app_core.users settings ON settings.id = creation.owner_user_id
      WHERE creation.character_id = ${characterId}::uuid
    `;
    if (isOfficialCreator(profile?.owner_user_id))
      return { author_name: '', ...cardFormatMark(profile?.card_format) };
    if (profile)
      return {
        author_name: publicAuthorName(profile),
        ...(profile.public_creator_id ? { public_creator_id: profile.public_creator_id } : {}),
        ...(viewerId && profile.owner_user_id === viewerId ? { is_owner: true } : {}),
        ...cardFormatMark(profile.card_format),
      };
  } catch (err) {
    log.warn(
      { err, event: 'character.author_lookup_failed' },
      'Character author credit unavailable'
    );
  }
  return { author_name: originalCreator };
}
