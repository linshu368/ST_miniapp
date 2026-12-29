import type { FastifyInstance } from 'fastify';
import {
  ADVANCED_CARD_LIMITS,
  CreateAdvancedCardSchema,
  emptyAdvancedCardContent,
  ImportAdvancedCardSchema,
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
import { requireProductAuth } from '../middleware/product-auth.js';
import { bindBusinessContext } from '../platform/observability/context.js';
import { advancedCardFailure, advancedCardId, handleAdvancedCard } from './advanced-card-http.js';

/** 只挡新建和导入；已有的卡照常读、改、发布，关掉入口不影响作者手里的卡。 */
function assertCreationOpen(): void {
  if (BASE_FEATURES['creation.advanced'].state !== 'enabled')
    throw advancedCardFailure('FEATURE_UNAVAILABLE');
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
    handleAdvancedCard('import', async (request, ownerId): Promise<ImportAdvancedCardData> => {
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
    handleAdvancedCard('create', async (request, ownerId): Promise<GetAdvancedCardData> => {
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
    handleAdvancedCard(
      'read',
      async (request, ownerId): Promise<GetAdvancedCardData> => ({
        card: await repo.get(advancedCardId(request), ownerId),
      })
    )
  );

  app.patch(
    '/api/advanced-cards/:id',
    options,
    handleAdvancedCard('save', async (request, ownerId): Promise<GetAdvancedCardData> => {
      const id = advancedCardId(request);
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
    handleAdvancedCard(action, async (request, ownerId): Promise<GetAdvancedCardData> => {
      const id = advancedCardId(request);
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
    handleAdvancedCard('image', async (request, ownerId): Promise<TransferAdvancedImageData> => {
      const id = advancedCardId(request);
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
