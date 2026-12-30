import { FastifyInstance, type FastifyBaseLogger } from 'fastify';
import {
  discoverableCharacterWhere,
  listedCharacterWhere,
  canUseCharacter,
} from '../features/creator/access.js';
import {
  resolveCreatorCoverUrl,
  resolvePublicCreatorCoverUrls,
} from '../features/creator/covers.js';
import { CharacterDraftSchema } from '@miniapp/shared';
import { CreatorCharacterIdSchema } from '@miniapp/shared';
import { callDbFunction, prisma } from '../lib/db.js';
import { toPublicBucketThumbUrl } from '../lib/image-thumbnail.js';
import { config } from '../platform/config.js';
import {
  LOBBY_FEATURED_POSITION_COUNT,
  LOBBY_ROTATION_HEAD_SIZE,
  ok,
  fail,
  parseLobbySort,
  PublicLobbyHeadIdsSchema,
} from '@miniapp/shared';
import type {
  GetCharactersData,
  GetCharacterByIdData,
  CharacterSummary,
  CharacterDetail,
  LobbyLatestBadgeData,
} from '@miniapp/shared';
import { readLobbyHeadRows } from '../features/lobby/recommendation-repository.js';
import { getPublicLobbyHeadOrder } from '../features/lobby/recommendation.js';
import { loadCharacterRankingScores } from '../features/lobby/ranking-stats.js';
import { buildRecommendedOrder } from '../features/lobby/recommended-ranking.js';
import { resolveLobbyFeaturedIds } from '../features/lobby/featured.js';
import { loadLobbyFeaturedIdSet } from '../features/lobby/featured-snapshot.js';
import { hasNewLobbyCharacters } from '../lib/lobby-latest-badge.js';
import {
  USER_MARK_KEYS,
  UserMarksRepository,
} from '../infrastructure/repositories/UserMarksRepository.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { optionalProductAuth, requireProductAuth } from '../middleware/product-auth.js';
import { Prisma } from '@prisma/client';
import { isOfficialCreator } from '../features/creator/official.js';
import { publicAuthorName, publicCreatorIdSql } from '../features/creator/public-author.js';
import { readContinuationCharacterDetail } from '../features/continuations/detail.js';
import { cardFormatMark } from '../features/advanced-card/card-format.js';

const CHARACTER_STORAGE_BUCKET = process.env.CHARACTER_STORAGE_BUCKET || 'character-assets';
const BASE_LIST_CACHE_TTL_MS = 8_000;

interface DiscoverableCharacterRow {
  id: string;
  name: string;
  description: string;
  avatar_url: string;
  tags: unknown;
  creator: string;
  created_at: Date;
  listing: { last_listed_at: Date | null } | null;
  creation: { card_format: string } | null;
}

const baseListCache = new Map<string, { expiresAt: number; rows: DiscoverableCharacterRow[] }>();
const baseListInflight = new Map<string, Promise<DiscoverableCharacterRow[]>>();

export function clearDiscoverableCharactersCache(): void {
  baseListCache.clear();
  baseListInflight.clear();
}

async function loadDiscoverableCharacters(
  sort: 'recommended' | 'latest'
): Promise<DiscoverableCharacterRow[]> {
  const cached = baseListCache.get(sort);
  if (cached && cached.expiresAt > Date.now()) return cached.rows;
  const existing = baseListInflight.get(sort);
  if (existing) return existing;

  const task = prisma.character
    .findMany({
      where:
        sort === 'recommended'
          ? { ...discoverableCharacterWhere, is_test: false }
          : discoverableCharacterWhere,
      // 「最新」只看最后上架时间；「推荐」先取运营顺序，再在内存里做动态排序。
      orderBy:
        sort === 'latest'
          ? [{ listing: { last_listed_at: 'desc' } }, { created_at: 'desc' }]
          : [{ listing: { sort_order: 'asc' } }, { created_at: 'desc' }],
      select: {
        id: true,
        name: true,
        description: true,
        avatar_url: true,
        tags: true,
        creator: true,
        created_at: true,
        listing: { select: { last_listed_at: true } },
        creation: { select: { card_format: true } },
      },
    })
    .then((rows) => {
      baseListCache.set(sort, { expiresAt: Date.now() + BASE_LIST_CACHE_TTL_MS, rows });
      return rows;
    })
    .finally(() => {
      if (baseListInflight.get(sort) === task) baseListInflight.delete(sort);
    });
  baseListInflight.set(sort, task);
  return task;
}

export function resolveCharacterAvatarUrl(
  characterId: string,
  avatarUrl: string | null | undefined
): string {
  const existing = avatarUrl?.trim();
  if (existing) return existing;
  if (!config.supabase.url) return '';

  const storagePath = `characters/platform_${characterId}.png`;
  return `${config.supabase.url}/storage/v1/object/public/${CHARACTER_STORAGE_BUCKET}/${storagePath}`;
}

/** Only call after discoverability or viewer access has been established. */
export async function resolveCharacterDisplayAvatarUrl(
  characterId: string,
  avatarUrl: string | null | undefined
): Promise<string> {
  if (avatarUrl?.startsWith('creator-cover:'))
    return (await resolveCreatorCoverUrl(avatarUrl.slice('creator-cover:'.length))) ?? '';
  return resolveCharacterAvatarUrl(characterId, avatarUrl);
}

export async function resolvePublicCharacterAvatarUrls(
  cards: { id: string; avatar_url: string }[],
  log: FastifyBaseLogger
): Promise<Map<string, string>> {
  const prefix = 'creator-cover:';
  const coverIds = cards
    .filter((c) => c.avatar_url.startsWith(prefix))
    .map((c) => c.avatar_url.slice(prefix.length));
  const signed = await resolvePublicCreatorCoverUrls(coverIds, log);
  return new Map(
    cards.map((c) => {
      if (c.avatar_url.startsWith(prefix)) {
        return [c.id, signed.get(c.avatar_url.slice(prefix.length)) ?? ''];
      }
      const resolved = resolveCharacterAvatarUrl(c.id, c.avatar_url);
      return [
        c.id,
        config.supabase.characterAssetsStaticThumbsEnabled
          ? toPublicBucketThumbUrl(resolved, CHARACTER_STORAGE_BUCKET)
          : resolved,
      ];
    })
  );
}

/** Fetch only the first currently visible cards in this saved order. Checking at read
 * time keeps private/delisted cards out and fills gaps from the same batch's tail. */
export async function loadLobbyHeadCards(
  orderedIds: string[],
  log: FastifyBaseLogger
): Promise<CharacterSummary[]> {
  const rows = await readLobbyHeadRows(prisma, orderedIds);
  if (!rows.length) return [];
  const [avatars, featured] = await Promise.all([
    resolvePublicCharacterAvatarUrls(rows, log),
    loadLobbyFeaturedIdSet(log),
  ]);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    avatar_url: avatars.get(row.id) ?? '',
    personality_tags: Array.isArray(row.tags)
      ? row.tags.filter((tag): tag is string => typeof tag === 'string')
      : [],
    author_name: row.creator,
    is_featured: featured.has(row.id),
    ...cardFormatMark(row.card_format),
  }));
}

/** Detail-only credit (author and card type): do not fan author-profile lookups out over the lobby list. */
async function resolveCharacterDetailCredit(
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

// 与首页列表用同一套可见性过滤：用户看不到的角色卡不该点亮 New。
async function findLatestListedAt(log: FastifyBaseLogger): Promise<Date | null> {
  try {
    const listed = await prisma.character.findFirst({
      where: {
        AND: [discoverableCharacterWhere, { listing: { is: { last_listed_at: { not: null } } } }],
      },
      orderBy: { listing: { last_listed_at: 'desc' } },
      select: { listing: { select: { last_listed_at: true } } },
    });
    return listed?.listing?.last_listed_at ?? null;
  } catch (err) {
    // New 角标只是辅助提醒；角色聚合查询异常时关闭角标，不能让首页跟着不可用。
    log.warn({ err }, 'Failed to resolve latest character listing timestamp');
    return null;
  }
}

function registerCharacterList(app: FastifyInstance): void {
  app.get('/api/characters', async (request, reply) => {
    const query = request.query as { sort?: unknown; limit?: unknown; ids?: unknown };
    const sort = parseLobbySort(query.sort);
    const headOnly = sort === 'recommended' && query.limit === String(LOBBY_ROTATION_HEAD_SIZE);
    const requestedIds =
      query.ids === undefined ? undefined : PublicLobbyHeadIdsSchema.safeParse(query.ids);
    if (requestedIds && (!requestedIds.success || !headOnly || query.sort !== 'recommended')) {
      return reply.code(400).send(fail('BAD_REQUEST', '公共推荐首屏请求无效'));
    }
    if (headOnly) {
      const order = requestedIds?.data ?? (await getPublicLobbyHeadOrder());
      const cards = await loadLobbyHeadCards(order, request.log);
      reply.header('Cache-Control', 'no-store');
      return reply.send(ok<GetCharactersData>({ characters: cards }));
    }

    // 8s 短 TTL 单飞缓存底表，冷启动位洗牌仍按每次请求在内存中执行（<1ms），不钉死随机结果。
    const characters = await loadDiscoverableCharacters(sort);

    const charactersWithListingTime = characters.map((c) => {
      const listedAt = c.listing?.last_listed_at ?? c.created_at;
      return listedAt instanceof Date ? { ...c, listedAtMs: listedAt.getTime() } : c;
    });

    let ordered = charactersWithListingTime;
    let featuredIds = new Set<string>();

    if (sort === 'recommended') {
      const snapshot = await loadCharacterRankingScores();
      // 排序分不可用（job 还没跑过第一轮，或查询失败）时保持运营顺序。
      // 不能把空结果当成「所有卡样本都是 0」——那会让整个大厅落进冷启动池被随机打乱。
      ordered = snapshot
        ? buildRecommendedOrder({
            operatorOrdered: charactersWithListingTime,
            scores: snapshot.scores,
            minSample: snapshot.minSample,
            protectedPrefix: LOBBY_FEATURED_POSITION_COUNT,
            now: Date.now(),
          })
        : charactersWithListingTime;

      featuredIds = resolveLobbyFeaturedIds({
        operatorOrdered: charactersWithListingTime,
        snapshot,
      });
    }

    // A cover is optional public presentation: one storage failure must not reject the directory.
    const avatarUrls = await resolvePublicCharacterAvatarUrls(ordered, request.log);
    const charactersSummary: CharacterSummary[] = ordered.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      avatar_url: avatarUrls.get(c.id) ?? '',
      personality_tags: Array.isArray(c.tags) ? (c.tags as string[]) : [],
      author_name: c.creator,
      // 「最新」页不残留热门金框。
      is_featured: featuredIds.has(c.id),
      ...cardFormatMark(c.creation?.card_format),
    }));

    // 推荐页的冷启动卡每次请求重排，缓存会把随机结果钉死；「最新」页是确定顺序，保留 60 秒。
    reply.header(
      'Cache-Control',
      sort === 'recommended'
        ? 'no-store'
        : 'public, max-age=60, s-maxage=60, stale-while-revalidate=60'
    );
    return reply.send(ok<GetCharactersData>({ characters: charactersSummary }));
  });
}

function registerCharacterLatestBadge(app: FastifyInstance): void {
  const userMarks = new UserMarksRepository();

  // 首页「最新」入口的 New 提醒。判定全在服务端，用户换端进出算出的结果一致。
  app.get(
    '/api/characters/latest-badge',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const user = await getOrCreateDbUser(request.user);
      const [latestListedAt, lastSeenAt] = await Promise.all([
        findLatestListedAt(request.log),
        userMarks
          .readOne(user.id, USER_MARK_KEYS.charactersLatestSeen)
          .then((mark) => mark?.last_at ?? null),
      ]);

      reply.header('Cache-Control', 'no-store');
      return reply.send(
        ok<LobbyLatestBadgeData>({ has_new: hasNewLobbyCharacters(latestListedAt, lastSeenAt) })
      );
    }
  );

  // 点进「最新」即算看过本轮上新，列表为空也算；下一批角色卡上架后 New 自然恢复。
  app.post(
    '/api/characters/latest-seen',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const user = await getOrCreateDbUser(request.user);
      await userMarks.touch(user.id, USER_MARK_KEYS.charactersLatestSeen);

      reply.header('Cache-Control', 'no-store');
      return reply.send(ok<LobbyLatestBadgeData>({ has_new: false }));
    }
  );
}

/** 会话绑定的卡版本（剧情冻结在开聊时；作者署名跟作者当前公开名）。会话不可用返回 'unavailable'。 */
async function readSessionCharacterDetail(
  id: string,
  viewerId: string,
  sessionId: string,
  log: FastifyBaseLogger
): Promise<CharacterDetail | 'unavailable' | null> {
  const { data: snapshot, error } = await callDbFunction<unknown>(
    Prisma.sql`app_core.read_session_character_version(
      p_character_id => ${id}::uuid,
      p_user_id => ${viewerId}::uuid,
      p_session_id => ${sessionId}::uuid,
      p_presentation => true
    )`,
    AbortSignal.timeout(5_000)
  );
  if (error?.code === 'P0404') return 'unavailable';
  if (error) throw error;
  if (!snapshot) return null;
  const frozen = snapshot as {
    name: string;
    description: string;
    avatar_url: string;
    tags: string[];
    creator: string;
    first_mes: string;
    creator_notes: string;
  };
  const [avatarUrl, credit] = await Promise.all([
    resolveCharacterDisplayAvatarUrl(id, frozen.avatar_url),
    resolveCharacterDetailCredit(id, frozen.creator, viewerId, log),
  ]);
  return {
    id,
    name: frozen.name,
    description: frozen.description,
    avatar_url: avatarUrl,
    personality_tags: frozen.tags,
    ...credit,
    is_featured: false,
    greeting: frozen.first_mes,
    creator_notes: frozen.creator_notes,
  };
}

function registerCharacterDetail(app: FastifyInstance): void {
  app.get(
    '/api/characters/:id',
    {
      preHandler: [optionalProductAuth],
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const viewerId = request.user ? (await getOrCreateDbUser(request.user)).id : null;
      reply.header('Cache-Control', 'private, no-store');
      // 续章没有上架行，走自己的详情；和权限判断并行，普通卡只多一次按主键查不到的读取、不加等待。
      const [usable, continuation] = await Promise.all([
        canUseCharacter(viewerId, id),
        readContinuationCharacterDetail(id, viewerId, resolveCharacterDisplayAvatarUrl),
      ]);
      if (!usable) return reply.status(404).send(fail('NOT_FOUND', 'Character not found'));
      if (continuation) return reply.send(ok<GetCharacterByIdData>({ character: continuation }));
      const sessionId = (request.query as { session_id?: string }).session_id;
      if (sessionId !== undefined) {
        if (!viewerId) return reply.code(401).send(fail('UNAUTHORIZED', '请重新打开小程序'));
        if (!CreatorCharacterIdSchema.safeParse(sessionId).success)
          return reply.code(400).send(fail('BAD_REQUEST', '会话无效'));
        const frozen = await readSessionCharacterDetail(id, viewerId, sessionId, request.log);
        if (frozen === 'unavailable') return reply.code(404).send(fail('NOT_FOUND', '会话不可用'));
        if (frozen) return reply.send(ok<GetCharacterByIdData>({ character: frozen }));
      }

      // 金框判定必须与大厅同源，走共享快照（2s + single-flight）。原来每个请求都现拉一遍
      // 全量在架 id，与 findFirst 并行各占一条 Prisma 连接，池紧张时把等待放大一倍。
      // select 只取契约字段，不拖 raw_card 等大 JSON。
      const [character, featuredIds] = await Promise.all([
        prisma.character.findFirst({
          where: { id, ...listedCharacterWhere },
          select: {
            id: true,
            name: true,
            description: true,
            avatar_url: true,
            tags: true,
            creator: true,
            first_mes: true,
            creator_notes: true,
          },
        }),
        loadLobbyFeaturedIdSet(request.log),
      ]);

      if (!character) {
        return reply.status(404).send(fail('NOT_FOUND', 'Character not found'));
      }

      // Draft fields are fetched only for their real author, never returned to another viewer.
      const owned = viewerId
        ? await prisma.characterCreation.findFirst({
            where: { character_id: id, owner_user_id: viewerId },
            select: { draft: true, cover_asset_id: true },
          })
        : null;
      const draft = owned ? CharacterDraftSchema.parse(owned.draft) : null;
      const [avatarUrl, credit] = await Promise.all([
        owned
          ? owned.cover_asset_id
            ? resolveCreatorCoverUrl(owned.cover_asset_id)
            : Promise.resolve('')
          : resolveCharacterDisplayAvatarUrl(character.id, character.avatar_url),
        resolveCharacterDetailCredit(character.id, character.creator, viewerId, request.log),
      ]);
      const characterDetail: CharacterDetail = {
        id: character.id,
        name: draft?.name ?? character.name,
        description: draft?.description ?? character.description,
        avatar_url: avatarUrl ?? '',
        personality_tags:
          draft?.tags ?? (Array.isArray(character.tags) ? (character.tags as string[]) : []),
        ...credit,
        ...(owned ? { is_owner: true } : {}),
        is_featured: featuredIds.has(character.id),
        greeting: draft?.opening ?? character.first_mes,
        creator_notes: character.creator_notes,
      };

      return reply.send(ok<GetCharacterByIdData>({ character: characterDetail }));
    }
  );
}

export default async function characterRoutes(app: FastifyInstance) {
  registerCharacterList(app);
  registerCharacterLatestBadge(app);
  registerCharacterDetail(app);
}
