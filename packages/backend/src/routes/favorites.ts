/**
 * backend / routes / favorites.ts
 *
 * GET    /api/favorites/ids        — 当前用户收藏的角色卡 id，供首页 / 详情 / 对话页共享状态
 * GET    /api/favorites           — 收藏列表（角色卡摘要，按收藏时间倒序）
 * PUT    /api/favorites/:id       — 收藏
 * DELETE /api/favorites/:id       — 取消收藏
 */

import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import {
  fail,
  ok,
  type CharacterSummary,
  type GetCharacterFavoriteIdsData,
  type GetCharacterFavoritesData,
  type SetCharacterFavoriteData,
} from '@miniapp/shared';
import { requireProductAuth } from '../middleware/product-auth.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { prisma } from '../lib/db.js';
import { requestLogger } from '../lib/logger.js';
import { resolveCharacterDisplayAvatarUrl } from './characters.js';
import { loadLobbyFeaturedIdSet } from '../features/lobby/featured-snapshot.js';
import { cardFormatMark } from '../features/advanced-card/card-format.js';
import { listedCharacterWhere } from '../features/creator/access.js';
import { MiniappCharacterFavoriteRepository } from '../infrastructure/repositories/MiniappCharacterFavoriteRepository.js';
import {
  readContinuationSummaryRows,
  toContinuationSummaries,
} from '../features/continuations/queries.js';

const CHARACTER_ID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** 按收藏时间倒序的摘要：普通卡要在架，续章另取摘要（收藏函数已按 can_use_character 过滤）。 */
async function readFavoriteSummaries(
  favoriteRows: Array<{ character_id: string }>,
  log: FastifyBaseLogger
): Promise<CharacterSummary[]> {
  // 金框与大厅同源，走共享快照；摘要只按收藏 id 取，不再为了金框把整个大厅拉一遍。
  // 可见性过滤保留：RPC 已过滤下架卡，这里兜住 RPC 与本次查询之间的竞态。
  const favoriteIds = favoriteRows.map((favorite) => favorite.character_id);
  const [rows, featuredIds, continuationRows] = await Promise.all([
    prisma.character.findMany({
      where: {
        id: { in: favoriteIds },
        ...listedCharacterWhere,
      },
      select: {
        id: true,
        name: true,
        description: true,
        avatar_url: true,
        tags: true,
        creator: true,
        creation: { select: { card_format: true } },
      },
    }),
    loadLobbyFeaturedIdSet(log),
    readContinuationSummaryRows(favoriteIds),
  ]);

  const byId = new Map(rows.map((character) => [character.id, character]));
  const continuations = new Map(
    (await toContinuationSummaries(continuationRows, log)).map((item) => [item.id, item])
  );

  // 保留 RPC 的收藏时间倒序；RPC 已过滤下架卡，这里的 flatMap 只兜底极窄的竞态窗口。
  const characterResults = await Promise.all(
    favoriteRows.map(async (favorite): Promise<CharacterSummary | null> => {
      const continuation = continuations.get(favorite.character_id);
      if (continuation) return continuation;
      const character = byId.get(favorite.character_id);
      if (!character) return null;
      return {
        id: character.id,
        name: character.name,
        description: character.description,
        avatar_url: await resolveCharacterDisplayAvatarUrl(character.id, character.avatar_url),
        personality_tags: Array.isArray(character.tags) ? (character.tags as string[]) : [],
        author_name: character.creator,
        is_featured: featuredIds.has(character.id),
        ...cardFormatMark(character.creation?.card_format),
      };
    })
  );
  return characterResults.filter((character): character is CharacterSummary => character !== null);
}

export default async function favoriteRoutes(app: FastifyInstance) {
  const favorites = new MiniappCharacterFavoriteRepository();

  app.get('/api/favorites/ids', { preHandler: [requireProductAuth] }, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

    const log = requestLogger(request.log, 'favorites');
    try {
      const dbUser = await getOrCreateDbUser(request.user);
      const rows = await favorites.list(dbUser.id);
      return reply.send(
        ok<GetCharacterFavoriteIdsData>({
          character_ids: rows.map((row) => row.character_id),
        })
      );
    } catch (err) {
      log.sys.error({ event: 'favorites.ids.failed', err }, '/api/favorites/ids failed');
      return reply.status(500).send(fail('INTERNAL_ERROR', '收藏状态读取失败'));
    }
  });

  app.get('/api/favorites', { preHandler: [requireProductAuth] }, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

    const log = requestLogger(request.log, 'favorites');
    try {
      const dbUser = await getOrCreateDbUser(request.user);
      const favoriteRows = await favorites.list(dbUser.id);
      if (favoriteRows.length === 0) {
        return reply.send(ok<GetCharacterFavoritesData>({ characters: [] }));
      }

      const characters = await readFavoriteSummaries(favoriteRows, request.log);
      return reply.send(ok<GetCharacterFavoritesData>({ characters }));
    } catch (err) {
      log.sys.error({ event: 'favorites.list.failed', err }, '/api/favorites failed');
      return reply.status(500).send(fail('INTERNAL_ERROR', '收藏列表读取失败'));
    }
  });

  for (const [method, favorited] of [
    ['PUT', true],
    ['DELETE', false],
  ] as const) {
    app.route({
      method,
      url: '/api/favorites/:characterId',
      preHandler: [requireProductAuth],
      handler: async (request, reply) => {
        if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

        const { characterId } = request.params as { characterId: string };
        if (!CHARACTER_ID_REGEX.test(characterId)) {
          return reply.status(400).send(fail('INVALID_CHARACTER_ID', 'Invalid character id'));
        }

        const dbUser = await getOrCreateDbUser(request.user);
        try {
          const state = await favorites.set(dbUser.id, characterId, favorited);
          return reply.send(
            ok<SetCharacterFavoriteData>({
              favorite: {
                character_id: state.character_id,
                favorited: state.favorited,
              },
            })
          );
        } catch (err) {
          requestLogger(request.log, 'favorites').sys.warn(
            { event: 'favorites.update.failed', err, characterId },
            'favorite update failed'
          );
          return reply.status(400).send(fail('FAVORITE_UPDATE_FAILED', '收藏状态更新失败'));
        }
      },
    });
  }
}
