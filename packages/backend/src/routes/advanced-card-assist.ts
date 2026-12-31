import type { FastifyInstance } from 'fastify';
import {
  ADVANCED_ASSIST_BUSY,
  ADVANCED_ASSIST_FAILED,
  ADVANCED_ASSIST_TOO_LONG,
  ADVANCED_CARD_LIMITS,
  AssistAdvancedCardSchema,
  type AssistAdvancedCardData,
} from '@miniapp/shared';
import { assistTooLong, runCardAssist } from '../features/advanced-card/assist/run.js';
import { AdvancedCardRepository } from '../features/advanced-card/repository.js';
import { requireProductAuth } from '../middleware/product-auth.js';
import { advancedCardFailure, advancedCardId, handleAdvancedCard } from './advanced-card-http.js';
import { withAssistSlot } from './assist-slot.js';

/** POST /api/advanced-cards/:id/assist：作者说一句，返回改好的整份引导页或美化；只返回，不保存。 */
export default async function advancedCardAssistRoutes(app: FastifyInstance) {
  const repo = new AdvancedCardRepository();
  app.post(
    '/api/advanced-cards/:id/assist',
    { preHandler: [requireProductAuth], bodyLimit: ADVANCED_CARD_LIMITS.bodyBytes },
    handleAdvancedCard(
      'assist',
      async (request, ownerId, reply): Promise<AssistAdvancedCardData> => {
        const id = advancedCardId(request);
        const body = AssistAdvancedCardSchema.parse(request.body);
        const card = await repo.get(id, ownerId);
        if (assistTooLong(body.current)) throw advancedCardFailure(ADVANCED_ASSIST_TOO_LONG);
        const busy = () => advancedCardFailure(ADVANCED_ASSIST_BUSY);
        return withAssistSlot(reply, ownerId, busy, async (signal) => {
          const started = performance.now();
          const { content, report } = await runCardAssist(card.content, body, signal);
          const { failures, cancelled, ...rest } = report;
          request.log[content === null && !cancelled ? 'warn' : 'info'](
            {
              event: 'advanced_card.assist.finished',
              target: body.target,
              outcome: content !== null ? 'succeeded' : cancelled ? 'cancelled' : 'failed',
              ...rest,
              failures,
              askChars: body.ask.length,
              currentChars: body.current.length,
              resultChars: content?.length ?? null,
              issueCount: body.issues.length,
              elapsedMs: Math.round(performance.now() - started),
            },
            'advanced card assist finished'
          );
          if (content === null) throw advancedCardFailure(ADVANCED_ASSIST_FAILED);
          return { content };
        });
      }
    )
  );
}
