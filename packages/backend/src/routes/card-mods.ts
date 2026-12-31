import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ADVANCED_ASSIST_BUSY,
  ADVANCED_ASSIST_FAILED,
  ADVANCED_CARD_LIMITS,
  AssistCardModSchema,
  CardModActiveQuerySchema,
  CardModMarketQuerySchema,
  CreateCardModSchema,
  emptyCardModContent,
  PublishCardModSchema,
  PutCardModChoicesSchema,
  SaveCardModSchema,
  SetCardModScopeSchema,
  TransferAdvancedImageSchema,
  type AssistCardModData,
  type CardModActiveData,
  type CardModLibraryData,
  type CardModMarketData,
  type GetCardModData,
  type PutCardModChoicesData,
  type TransferAdvancedImageData,
} from '@miniapp/shared';
import { storableJson } from '../features/advanced-card/convert/index.js';
import {
  imageFailureReason,
  imageUnavailable,
  transferCardImage,
} from '../features/advanced-card/images.js';
import { runModAssist } from '../features/card-mods/assist.js';
import {
  dropCardMod,
  readActiveCardMods,
  readCardModLibrary,
  readCardModMarket,
  saveCardModChoices,
  setCardModScope,
} from '../features/card-mods/catalog.js';
import {
  cardModFailure,
  createCardMod,
  deleteCardMod,
  getCardMod,
  publishCardMod,
  readPublishableCardMod,
  saveCardMod,
} from '../features/card-mods/repository.js';
import { reviewCardMod } from '../features/card-mods/review.js';
import { requireProductAuth } from '../middleware/product-auth.js';
import { withAssistSlot } from './assist-slot.js';
import { handleCardMod, uuidParam } from './card-mod-http.js';

/** 大世界卡的可选 MOD。都要登录：游客点 MOD 时前端先请他登录。 */
export default async function cardModRoutes(app: FastifyInstance) {
  registerPlayerRoutes(app);
  registerAuthorRoutes(app);
}

function registerPlayerRoutes(app: FastifyInstance): void {
  const options = { preHandler: [requireProductAuth] };

  app.get(
    '/api/card-mods/market',
    options,
    handleCardMod('market', async (request, userId): Promise<CardModMarketData> => {
      const query = CardModMarketQuerySchema.parse(request.query);
      return readCardModMarket(userId, query);
    })
  );
  app.get(
    '/api/card-mods/library',
    options,
    handleCardMod(
      'library',
      (_request, userId): Promise<CardModLibraryData> => readCardModLibrary(userId)
    )
  );
  app.delete(
    '/api/card-mods/library/:id',
    options,
    handleCardMod('drop', async (request, userId) => {
      await dropCardMod(userId, uuidParam(request));
      return {};
    })
  );
  app.get(
    '/api/card-mods/active',
    options,
    handleCardMod('active', async (request, userId): Promise<CardModActiveData> => {
      const { session_id } = CardModActiveQuerySchema.parse(request.query);
      return readActiveCardMods(userId, session_id);
    })
  );
  app.put(
    '/api/card-mods/:id/scope',
    options,
    handleCardMod('scope', async (request, userId): Promise<CardModActiveData> => {
      const modId = uuidParam(request);
      const { scope, session_id: sessionId } = SetCardModScopeSchema.parse(request.body);
      await setCardModScope({ userId, modId, scope, sessionId });
      return readActiveCardMods(userId, sessionId);
    })
  );
  app.put(
    '/api/v1/conversations/:id/mod-choices',
    options,
    handleCardMod('choices', async (request, userId): Promise<PutCardModChoicesData> => {
      const { choices } = PutCardModChoicesSchema.parse(request.body);
      return {
        choices: await saveCardModChoices({ sessionId: uuidParam(request), userId, choices }),
      };
    })
  );
}

function registerAuthorRoutes(app: FastifyInstance): void {
  const options = {
    preHandler: [requireProductAuth],
    bodyLimit: ADVANCED_CARD_LIMITS.bodyBytes,
  };

  app.post(
    '/api/card-mods',
    options,
    handleCardMod('create', async (request, ownerId): Promise<GetCardModData> => {
      const { id, content } = CreateCardModSchema.parse(storableJson(request.body));
      return { mod: await createCardMod(id, ownerId, content ?? emptyCardModContent()) };
    })
  );
  app.get(
    '/api/card-mods/:id',
    options,
    handleCardMod(
      'read',
      async (request, ownerId): Promise<GetCardModData> => ({
        mod: await getCardMod(uuidParam(request), ownerId),
      })
    )
  );
  app.patch(
    '/api/card-mods/:id',
    options,
    handleCardMod('save', async (request, ownerId): Promise<GetCardModData> => {
      const id = uuidParam(request);
      const body = SaveCardModSchema.parse(storableJson(request.body));
      const mod = await saveCardMod({
        id,
        ownerId,
        expectedRevision: body.expected_revision,
        content: body.content,
      });
      return { mod };
    })
  );
  app.delete(
    '/api/card-mods/:id',
    options,
    handleCardMod('delete', async (request, ownerId) => {
      await deleteCardMod(uuidParam(request), ownerId);
      return {};
    })
  );
  app.post('/api/card-mods/:id/publish', options, handleCardMod('publish', publish));
  app.post('/api/card-mods/assist', options, handleCardMod('assist', assist));
  app.post(
    '/api/card-mods/image-transfers',
    options,
    handleCardMod('image', async (request, ownerId): Promise<TransferAdvancedImageData> => {
      const { url } = TransferAdvancedImageSchema.parse(request.body);
      try {
        const { asset_id, image_url } = await transferCardImage(ownerId, url);
        return { asset_id, image_url };
      } catch (err) {
        const reason = imageFailureReason(err);
        throw reason ? imageUnavailable(reason) : err;
      }
    })
  );
}

/** 说一句帮写：只返回写好的，不保存。 */
async function assist(
  request: FastifyRequest,
  userId: string,
  reply: FastifyReply
): Promise<AssistCardModData> {
  const body = AssistCardModSchema.parse(storableJson(request.body));
  const busy = () => cardModFailure(ADVANCED_ASSIST_BUSY);
  return withAssistSlot(reply, userId, busy, async (signal) => {
    const started = performance.now();
    const { data, report } = await runModAssist(body, signal);
    request.log[data || report.cancelled ? 'info' : 'warn'](
      {
        event: 'card_mod.assist.finished',
        outcome: data ? 'succeeded' : report.cancelled ? 'cancelled' : 'failed',
        ...report,
        askChars: body.ask.length,
        elapsedMs: Math.round(performance.now() - started),
      },
      'card mod assist finished'
    );
    if (!data) throw cardModFailure(ADVANCED_ASSIST_FAILED);
    return data;
  });
}

async function publish(request: FastifyRequest, ownerId: string): Promise<GetCardModData> {
  const id = uuidParam(request);
  const body = PublishCardModSchema.parse(request.body);
  const started = performance.now();
  const mod = await readPublishableCardMod(id, ownerId, body.expected_revision);
  const review = body.visibility === 'public' ? await reviewCardMod(mod.content) : 'skipped';
  const published = await publishCardMod({
    mod,
    ownerId,
    visibility: body.visibility,
    characterId: body.character_id,
  });
  request.log.info(
    {
      event: 'card_mod.publish.finished',
      modId: id,
      visibility: body.visibility,
      forOneCard: body.character_id !== null,
      review,
      elapsedMs: Math.round(performance.now() - started),
    },
    'card mod published'
  );
  return { mod: published };
}
