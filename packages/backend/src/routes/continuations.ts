/**
 * 续章（玩家把聊到一定轮数的对话公开，别人接着玩）。
 *
 * GET  /api/v1/conversations/:id/continuation-preview — 分享抽屉：条件、默认标题、底卡封面、能带上的设定
 * POST /api/v1/conversations/:id/continuations         — 发布（幂等键 request_id）
 * POST /api/continuations/badge-tap                     — 点了分享图标（「15%」角标点满 3 次不再显示）
 * GET  /api/characters/:id/continuations                — 底卡详情「玩家的续章」
 * GET  /api/continuations                               — 大厅里的续章（带 q 是搜索，不带是全部公开的）
 * GET  /api/creators/:id/continuations                  — 作者空间「续章」一栏
 * POST /api/continuations/:id/adopt                     — 「TA 还这样玩」用上一项
 *
 * 接手不单开接口：在续章上新建会话（POST /api/v1/conversations）就是接手，和角色卡的「开始对话」同一条路。
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  AdoptContinuationSettingRequestSchema,
  CONTINUATION_BADGE_TAP_LIMIT,
  fail,
  ListCharacterContinuationsQuerySchema,
  PublicCreatorSpaceQuerySchema,
  PublishContinuationRequestSchema,
  SearchContinuationsQuerySchema,
  type AdoptContinuationSettingData,
  type ContinuationBadgeTapData,
  type ContinuationSharePreviewData,
  type ListCharacterContinuationsData,
  type PublicCreatorContinuationsData,
  type PublishContinuationData,
  type SearchContinuationsData,
} from '@miniapp/shared';
import { canUseCharacter } from '../features/creator/access.js';
import { PUBLIC_CREATOR_PAGE_SIZE } from '../features/creator/public-author.js';
import { ContinuationError } from '../features/continuations/errors.js';
import { badId, runContinuationOperation, UUID } from '../features/continuations/http.js';
import {
  continuationTelegramLink,
  listContinuationsForBase,
  listCreatorSpaceContinuations,
  listLobbyContinuations,
  readContinuationSummaryRows,
  toContinuationSummaries,
} from '../features/continuations/queries.js';
import {
  publishContinuation,
  readShareStatus,
  toShareView,
} from '../features/continuations/repository.js';
import {
  adoptPlaySetting,
  pickIncluded,
  readSharerSettings,
} from '../features/continuations/settings.js';
import { ChatSessionRepository } from '../infrastructure/repositories/ChatSessionRepository.js';
import { MiniappUserSettingsRepository } from '../infrastructure/repositories/MiniappUserSettingsRepository.js';
import { ProsePresetRepository } from '../infrastructure/repositories/ProsePresetRepository.js';
import {
  USER_MARK_KEYS,
  UserMarksRepository,
} from '../infrastructure/repositories/UserMarksRepository.js';
import { readCardFormat } from '../features/advanced-chat/repository.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { optionalProductAuth, requireProductAuth } from '../middleware/product-auth.js';
import { resolveCharacterDisplayAvatarUrl } from './characters.js';

const AUTH = { preHandler: [requireProductAuth] };

async function currentUserId(request: FastifyRequest): Promise<string> {
  return (await getOrCreateDbUser(request.user!)).id;
}

function registerShareRoutes(app: FastifyInstance, sessions: ChatSessionRepository) {
  app.get('/api/v1/conversations/:id/continuation-preview', AUTH, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return badId(reply);
    return runContinuationOperation(request, reply, 'preview', async () => {
      const userId = await currentUserId(request);
      const session = await sessions.requireSession(id, userId);
      const [status, sharer] = await Promise.all([
        readShareStatus(userId, id),
        readSharerSettings(userId, session.character_id),
      ]);
      if (!status) throw new ContinuationError('CONTINUATION_UNAVAILABLE');
      const data: ContinuationSharePreviewData = {
        share: toShareView(status),
        default_title: `${status.base_name.trim().slice(0, 40)} · 第 ${status.story_turns} 轮`,
        base_cover_url: await resolveCharacterDisplayAvatarUrl(
          status.base_character_id,
          status.base_avatar_url
        ),
        settings: sharer.available,
        recommended_model_id: sharer.selectedModelId,
        // 和底卡同名的不替换（正文里那是角色名），预览也就不标。
        sharer_names: sharer.names.filter((name) => name !== status.base_name.trim()),
      };
      return { data, fields: { story_turns: status.story_turns } };
    });
  });

  app.post('/api/v1/conversations/:id/continuations', AUTH, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return badId(reply);
    const parsed = PublishContinuationRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send(fail('BAD_REQUEST', '分享内容不符合要求'));
    const body = parsed.data;
    return runContinuationOperation(request, reply, 'publish', async () => {
      const userId = await currentUserId(request);
      const session = await sessions.requireSession(id, userId);
      if ((await readCardFormat(session.character_id)) === 'advanced')
        throw new ContinuationError('CONTINUATION_UNAVAILABLE');
      const sharer = await readSharerSettings(userId, session.character_id);
      const published = await publishContinuation({
        userId,
        sessionId: id,
        requestId: body.request_id,
        title: body.title || null,
        description: body.description ?? null,
        coverAssetId: body.cover_asset_id,
        exposedTurns: body.exposed_turns,
        recommendedModelId: body.recommended_model_id,
        settings: pickIncluded(sharer.available, body.include),
        names: sharer.names,
        sharerName: sharer.sharerName,
      });
      const [summary] = await toContinuationSummaries(
        await readContinuationSummaryRows([published.character_id]),
        request.log
      );
      if (!summary) throw new Error('发布后读不到续章');
      const data: PublishContinuationData = {
        continuation: summary,
        telegram_link: await continuationTelegramLink(summary.id),
      };
      return {
        data,
        fields: {
          continuation_id: published.character_id,
          base_character_id: summary.continuation.base_character_id,
          exposed_turns: published.exposed_turns,
          story_turns: published.story_turns,
        },
      };
    });
  });

  app.post('/api/continuations/badge-tap', AUTH, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    return runContinuationOperation(request, reply, 'badge_tap', async () => {
      const userId = await currentUserId(request);
      const marks = new UserMarksRepository();
      await marks.touch(userId, USER_MARK_KEYS.continuationShareBadgeTap);
      const mark = await marks.readOne(userId, USER_MARK_KEYS.continuationShareBadgeTap);
      const data: ContinuationBadgeTapData = {
        show_badge: (mark?.count ?? 0) < CONTINUATION_BADGE_TAP_LIMIT,
      };
      return { data };
    });
  });
}

function registerListRoutes(app: FastifyInstance) {
  app.get(
    '/api/characters/:id/continuations',
    { preHandler: [optionalProductAuth] },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      if (!UUID.test(id)) return badId(reply);
      const query = ListCharacterContinuationsQuerySchema.safeParse(request.query ?? {});
      if (!query.success) return reply.status(400).send(fail('BAD_REQUEST', '查询参数无效'));
      reply.header('Cache-Control', 'private, no-store');
      return runContinuationOperation(request, reply, 'list', async () => {
        const { sort, page, limit } = query.data;
        const { total, rows } = await listContinuationsForBase({
          baseCharacterId: id,
          sort,
          page,
          limit,
        });
        const data: ListCharacterContinuationsData = {
          total,
          continuations: await toContinuationSummaries(rows, request.log),
          has_more: page * limit < total,
        };
        return { data, fields: { base_character_id: id } };
      });
    }
  );

  app.get('/api/continuations', { preHandler: [optionalProductAuth] }, async (request, reply) => {
    const query = SearchContinuationsQuerySchema.safeParse(request.query ?? {});
    if (!query.success) return reply.status(400).send(fail('BAD_REQUEST', '查询参数无效'));
    reply.header('Cache-Control', 'private, no-store');
    return runContinuationOperation(request, reply, 'list', async () => {
      const rows = await listLobbyContinuations(query.data);
      const data: SearchContinuationsData = {
        continuations: await toContinuationSummaries(rows, request.log),
      };
      return { data };
    });
  });

  app.get('/api/creators/:id/continuations', async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return badId(reply);
    const query = PublicCreatorSpaceQuerySchema.safeParse(request.query ?? {});
    if (!query.success) return reply.status(400).send(fail('BAD_REQUEST', '页码无效'));
    reply.header('Cache-Control', 'no-store');
    return runContinuationOperation(request, reply, 'list', async () => {
      const { page } = query.data;
      const { rows, hasMore } = await listCreatorSpaceContinuations(
        id,
        page,
        PUBLIC_CREATOR_PAGE_SIZE
      );
      const data: PublicCreatorContinuationsData = {
        continuations: await toContinuationSummaries(rows, request.log),
        page,
        has_more: hasMore,
      };
      return { data };
    });
  });
}

function registerAdoptRoutes(app: FastifyInstance) {
  const settings = new MiniappUserSettingsRepository();
  const presets = new ProsePresetRepository();

  app.post('/api/continuations/:id/adopt', AUTH, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return badId(reply);
    const parsed = AdoptContinuationSettingRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send(fail('BAD_REQUEST', '请求无效'));
    return runContinuationOperation(request, reply, 'adopt', async () => {
      const userId = await currentUserId(request);
      if (!(await canUseCharacter(userId, id)))
        throw new ContinuationError('CONTINUATION_UNAVAILABLE');
      const data: AdoptContinuationSettingData = await adoptPlaySetting({
        userId,
        productUser: request.user!,
        characterId: id,
        key: parsed.data.key,
        settings,
        presets,
      });
      return { data, fields: { continuation_id: id } };
    });
  });
}

export default async function continuationRoutes(app: FastifyInstance) {
  registerShareRoutes(app, new ChatSessionRepository());
  registerListRoutes(app);
  registerAdoptRoutes(app);
}
