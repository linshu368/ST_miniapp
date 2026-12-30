import type { FastifyInstance } from 'fastify';
import {
  AdminImportAdvancedCardRequestSchema,
  ok,
  type AdminImportAdvancedCardData,
} from '@miniapp/shared';
import { authorizeAdminActor } from '../features/admin-access/session.js';
import { importPurchasedCard } from '../features/advanced-card/batch-import.js';
import { clearLobbyFeaturedSnapshot } from '../features/lobby/featured-snapshot.js';
import { sendAdvancedCardFailure } from './advanced-card-http.js';

/** 卡最大 8MB，再加一张 20MB 的图（base64 会大三分之一） */
const BODY_LIMIT = 36 * 1024 * 1024;

export default async function adminAdvancedCardRoutes(app: FastifyInstance) {
  // 运营 CLI 专用：一次一张，哪张失败只重来哪张
  app.post(
    '/api/admin/advanced-cards/import',
    { bodyLimit: BODY_LIMIT },
    async (request, reply) => {
      const actor = await authorizeAdminActor(request, reply, 'write');
      if (!actor) return reply;
      const started = performance.now();
      try {
        const input = AdminImportAdvancedCardRequestSchema.parse(request.body);
        const data = await importPurchasedCard(input);
        if (data.public) clearLobbyFeaturedSnapshot();
        request.log.info(
          {
            kind: 'biz',
            event: 'admin.advanced_card.imported',
            outcome: 'succeeded',
            operator: actor.userId,
            characterId: data.id,
            batch: input.batch,
            source: data.source,
            created: data.created,
            public: data.public,
            skippedKinds: data.notes.map((note) => note.kind),
            elapsedMs: Math.round(performance.now() - started),
          },
          '运营导入买来的大世界卡'
        );
        return reply.send(ok<AdminImportAdvancedCardData>(data));
      } catch (err) {
        return sendAdvancedCardFailure(request, reply, 'admin-import', err);
      }
    }
  );
}
