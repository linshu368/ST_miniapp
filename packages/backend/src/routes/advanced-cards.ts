import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ADVANCED_CARD_LIMITS,
  ADVANCED_IMAGE_UNAVAILABLE,
  ADVANCED_IMPORT_TOO_LARGE,
  ADVANCED_IMPORT_UNRECOGNIZED,
  CreateAdvancedCardSchema,
  CreatorCharacterIdSchema,
  emptyAdvancedCardContent,
  fail,
  ImportAdvancedCardSchema,
  ok,
  PublishAdvancedCardSchema,
  SaveAdvancedCardSchema,
  TransferAdvancedImageSchema,
  type GetAdvancedCardData,
  type ImportAdvancedCardData,
  type TransferAdvancedImageData,
} from '@miniapp/shared';
import { convertCard, storableJson } from '../features/advanced-card/convert/index.js';
import {
  imageFailureReason,
  imageUnavailable,
  transferCardImage,
} from '../features/advanced-card/images.js';
import { AdvancedCardRepository } from '../features/advanced-card/repository.js';
import { BASE_FEATURES } from '../features/client-policy/config/base.js';
import { clearLobbyFeaturedSnapshot } from '../features/lobby/featured-snapshot.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';
import { bindBusinessContext } from '../platform/observability/context.js';

const ERRORS: Record<string, { status: number; code: string; message: string }> = {
  [ADVANCED_IMPORT_UNRECOGNIZED]: {
    status: 422,
    code: ADVANCED_IMPORT_UNRECOGNIZED,
    message: '没认出这个文件，请选春水、风月或酒馆导出的角色卡',
  },
  [ADVANCED_IMPORT_TOO_LARGE]: {
    status: 413,
    code: ADVANCED_IMPORT_TOO_LARGE,
    message: '内容超过上限，请精简后再试',
  },
  [ADVANCED_IMAGE_UNAVAILABLE]: {
    status: 422,
    code: ADVANCED_IMAGE_UNAVAILABLE,
    message: '这张图片没能存下来，请换一张',
  },
  FEATURE_UNAVAILABLE: { status: 403, code: 'FORBIDDEN', message: '高级创作暂未开放' },
  P0404: { status: 404, code: 'NOT_FOUND', message: '角色或图片已不可用' },
  P0409: { status: 409, code: 'CONFLICT', message: '这份角色已更新，请重新加载后再操作' },
  P0429: { status: 429, code: 'RATE_LIMITED', message: '创作有点频繁，请稍后再试' },
  '22023': { status: 400, code: 'BAD_REQUEST', message: '请先补齐角色必填内容' },
};

const errorCode = (err: unknown): string =>
  err instanceof Error && 'code' in err && typeof err.code === 'string' ? err.code : 'UNKNOWN';

function sendFailure(request: FastifyRequest, reply: FastifyReply, action: string, err: unknown) {
  if (err instanceof Error && err.name === 'ZodError')
    return reply.code(400).send(fail('BAD_REQUEST', '填写内容有误或超过上限，请检查后重试'));
  const code = errorCode(err);
  if (code === 'MISSING_FIELDS')
    return reply.code(400).send(fail('MISSING_FIELDS', (err as Error).message));
  const known = ERRORS[code];
  if (known) {
    request.log.info(
      { event: 'advanced_card.request.rejected', action, code },
      'advanced card request rejected'
    );
    return reply.code(known.status).send(fail(known.code, known.message));
  }
  // 原始报错可能带卡的正文或图片链接，只记错误码
  request.log.error(
    {
      err: Object.assign(new Error('Advanced card operation failed'), { code }),
      event: 'advanced_card.request.failed',
      action,
    },
    'advanced card operation failed'
  );
  return reply.code(503).send(fail('SERVICE_UNAVAILABLE', '暂时没能完成，请稍后重试'));
}

const handle =
  (action: string, run: (request: FastifyRequest, ownerId: string) => Promise<unknown>) =>
  async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'private, no-store');
    try {
      if (!request.user) return reply.code(401).send(fail('UNAUTHORIZED', '请先登录'));
      return reply.send(ok(await run(request, (await getOrCreateDbUser(request.user)).id)));
    } catch (err) {
      return sendFailure(request, reply, action, err);
    }
  };

const cardId = (request: FastifyRequest): string => {
  const id = CreatorCharacterIdSchema.parse((request.params as { id: string }).id);
  bindBusinessContext({ character_id: id, creation_id: id });
  return id;
};

/** 只挡新建和导入；已有的卡照常读、改、发布，关掉入口不影响作者手里的卡。 */
function assertCreationOpen(): void {
  if (BASE_FEATURES['creation.advanced'].state !== 'enabled')
    throw Object.assign(new Error('advanced creation closed'), { code: 'FEATURE_UNAVAILABLE' });
}

export default async function advancedCardRoutes(app: FastifyInstance) {
  const repo = new AdvancedCardRepository();
  const options = {
    preHandler: [requireProductAuth],
    bodyLimit: ADVANCED_CARD_LIMITS.bodyBytes,
  };

  app.post(
    '/api/advanced-cards/import',
    options,
    handle('import', async (request, ownerId): Promise<ImportAdvancedCardData> => {
      assertCreationOpen();
      const started = performance.now();
      const { id, raw } = ImportAdvancedCardSchema.parse(request.body);
      bindBusinessContext({ character_id: id, creation_id: id });
      const stored = storableJson(raw) as Record<string, unknown>;
      const { source, content, notes } = convertCard(stored);
      const card = await repo.create({ id, ownerId, content, source, raw: stored });
      request.log.info(
        {
          event: 'advanced_card.import.finished',
          source,
          contentChars: JSON.stringify(content).length,
          worldBookCount: content.prompt.world_book.length,
          textRuleCount: content.prompt.text_rules.length,
          hasGuide: content.display.guide_html.length > 0,
          skippedKinds: notes.map((note) => note.kind),
          elapsedMs: Math.round(performance.now() - started),
        },
        'advanced card imported'
      );
      return { card, notes };
    })
  );

  app.post(
    '/api/advanced-cards',
    options,
    handle('create', async (request, ownerId): Promise<GetAdvancedCardData> => {
      assertCreationOpen();
      const { id } = CreateAdvancedCardSchema.parse(request.body);
      bindBusinessContext({ character_id: id, creation_id: id });
      const content = emptyAdvancedCardContent();
      return { card: await repo.create({ id, ownerId, content, source: 'blank' }) };
    })
  );

  app.get(
    '/api/advanced-cards/:id',
    options,
    handle(
      'read',
      async (request, ownerId): Promise<GetAdvancedCardData> => ({
        card: await repo.get(cardId(request), ownerId),
      })
    )
  );

  app.patch(
    '/api/advanced-cards/:id',
    options,
    handle('save', async (request, ownerId): Promise<GetAdvancedCardData> => {
      const id = cardId(request);
      const body = SaveAdvancedCardSchema.parse(storableJson(request.body));
      const card = await repo.save({
        id,
        ownerId,
        expectedRevision: body.expected_revision,
        content: body.content,
      });
      return { card };
    })
  );

  registerImageTransfer(app, repo);

  const publish = (action: 'publish' | 'visibility') =>
    handle(action, async (request, ownerId): Promise<GetAdvancedCardData> => {
      const id = cardId(request);
      const body = PublishAdvancedCardSchema.parse(request.body);
      const card = await repo.publish({
        id,
        ownerId,
        action,
        expectedRevision: body.expected_revision,
        visibility: body.visibility,
      });
      clearLobbyFeaturedSnapshot();
      return { card };
    });
  app.post('/api/advanced-cards/:id/publish', options, publish('publish'));
  app.put('/api/advanced-cards/:id/visibility', options, publish('visibility'));
}

function registerImageTransfer(app: FastifyInstance, repo: AdvancedCardRepository): void {
  app.post(
    '/api/advanced-cards/:id/image-transfers',
    { preHandler: [requireProductAuth] },
    handle('image', async (request, ownerId): Promise<TransferAdvancedImageData> => {
      const id = cardId(request);
      const { url } = TransferAdvancedImageSchema.parse(request.body);
      const started = performance.now();
      await repo.assertOwned(id, ownerId);
      let outcome = 'failed';
      try {
        const { reused, ...image } = await transferCardImage(ownerId, url);
        outcome = reused ? 'reused' : 'stored';
        return image;
      } catch (err) {
        const reason = imageFailureReason(err);
        outcome = reason ?? 'failed';
        throw reason ? imageUnavailable(reason) : err;
      } finally {
        request.log.info(
          {
            event: 'advanced_card.image.transferred',
            outcome,
            elapsedMs: Math.round(performance.now() - started),
          },
          'advanced card image transferred'
        );
      }
    })
  );
}
