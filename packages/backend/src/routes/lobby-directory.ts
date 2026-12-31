import type { FastifyInstance } from 'fastify';
import {
  fail,
  isCacheableLobbyDirectory,
  LOBBY_DIRECTORY_HEAD_SIZE,
  LOBBY_PUBLIC_CACHE_CONTROL,
  LobbyCardIdsSchema,
  LobbyDirectoryQuerySchema,
  ok,
  type GetCharactersData,
  type LobbyDirectoryData,
} from '@miniapp/shared';
import { discoverableCharacterWhere } from '../features/creator/access.js';
import { filterLobbyDirectory } from '../features/lobby/directory-filter.js';
import { orderLobbyDirectory } from '../features/lobby/directory-order.js';
import { loadLobbyFeaturedIdSet } from '../features/lobby/featured-snapshot.js';
import { prisma } from '../lib/db.js';
import { loadDiscoverableCharacters, summarizeCharacters } from './characters.js';

/**
 * 大厅列表分两步取：先给完整顺序和最前面的卡，往下翻时再按 id 取其余的卡。
 * 整份目录近 1MB，手机上每点一个标签都要等；`GET /api/characters` 的整份形式只留给旧安装包。
 */
export default async function lobbyDirectoryRoutes(app: FastifyInstance) {
  app.get('/api/characters/directory', async (request, reply) => {
    const parsed = LobbyDirectoryQuerySchema.safeParse(request.query);
    if (!parsed.success) return reply.code(400).send(fail('BAD_REQUEST', '角色列表请求无效'));
    const query = parsed.data;
    const rows = loadDiscoverableCharacters(query.sort === 'latest' ? 'latest' : 'recommended');
    const { ordered, featuredIds } = await orderLobbyDirectory(query.sort, rows, query.seed);
    const cards = filterLobbyDirectory(ordered, query);
    reply.header(
      'Cache-Control',
      isCacheableLobbyDirectory(query) ? LOBBY_PUBLIC_CACHE_CONTROL : 'no-store'
    );
    return reply.send(
      ok<LobbyDirectoryData>({
        order: cards.map((card) => card.id),
        characters: await summarizeCharacters(
          cards.slice(0, LOBBY_DIRECTORY_HEAD_SIZE),
          featuredIds,
          request.log
        ),
      })
    );
  });

  app.get('/api/characters/cards', async (request, reply) => {
    const ids = LobbyCardIdsSchema.safeParse((request.query as { ids?: unknown }).ids);
    if (!ids.success) return reply.code(400).send(fail('BAD_REQUEST', '角色列表请求无效'));
    const [rows, featuredIds] = await Promise.all([
      prisma.character.findMany({
        where: { AND: [discoverableCharacterWhere, { id: { in: ids.data } }] },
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
      loadLobbyFeaturedIdSet(request.log),
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    reply.header('Cache-Control', LOBBY_PUBLIC_CACHE_CONTROL);
    return reply.send(
      ok<GetCharactersData>({
        characters: await summarizeCharacters(
          ids.data.flatMap((id) => byId.get(id) ?? []),
          featuredIds,
          request.log
        ),
      })
    );
  });
}
