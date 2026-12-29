import type { FastifyInstance } from 'fastify';
import {
  PrepareExitCardRelayQuerySchema,
  RecordExitCardRelayEventBodySchema,
  fail,
  ok,
} from '@miniapp/shared';
import { isProductSessionUser } from '../features/product-auth/types.js';
import {
  prepareExitCardRelay,
  recordExitCardRelayEvent,
} from '../features/growth/exit-card-relay-experiment.js';
import { createFixedWindowLimiter, rateLimitUserKey } from '../lib/rate-limit.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';

const exitRelayLimiter = createFixedWindowLimiter({
  name: 'exit_card_relay',
  maxRequests: 30,
  windowMs: 60_000,
});

export default async function exitCardRelayRoutes(app: FastifyInstance) {
  // @frontend-ready: true — prefetches stage 3 exit-card-relay eligibility and candidate cards.
  app.get(
    '/api/growth/exit-card-relay',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      if (!exitRelayLimiter(request, reply, rateLimitUserKey(request.user))) return;

      const parsed = PrepareExitCardRelayQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send(fail('INVALID_PARAMS', '角色参数无效'));
      }

      const started = Date.now();
      try {
        const dbUser = await getOrCreateDbUser(request.user);
        const data = await prepareExitCardRelay({
          userId: dbUser.id,
          currentCharacterId: parsed.data.current_character_id,
          isTelegramNative: !isProductSessionUser(request.user),
          log: request.log,
        });
        request.log.debug(
          {
            event: 'growth.exit_card_relay.prepared',
            enabled: data.eligible,
            assigned_group: data.variant,
            count: data.cards.length,
            duration_ms: Date.now() - started,
          },
          'exit card relay prepared'
        );
        return reply.header('Cache-Control', 'private, no-store').send(ok(data));
      } catch (err) {
        request.log.warn(
          {
            err,
            event: 'growth.exit_card_relay.prepare_failed',
            duration_ms: Date.now() - started,
          },
          'exit card relay preparation failed'
        );
        return reply.status(503).send(fail('EXIT_RELAY_UNAVAILABLE', '推荐暂不可用'));
      }
    }
  );

  // @frontend-ready: true — persists stage 3 exit-card-relay enrollment on back tap and tracks card clicks.
  app.post(
    '/api/growth/exit-card-relay/events',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      if (!exitRelayLimiter(request, reply, rateLimitUserKey(request.user))) return;

      const parsed = RecordExitCardRelayEventBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send(fail('INVALID_PARAMS', '事件参数无效'));
      }

      const started = Date.now();
      try {
        const dbUser = await getOrCreateDbUser(request.user);
        const data = await recordExitCardRelayEvent({
          userId: dbUser.id,
          isTelegramNative: !isProductSessionUser(request.user),
          action: parsed.data.action,
        });
        request.log.info(
          {
            event: 'growth.exit_card_relay.event',
            action: parsed.data.action,
            assigned_group: data.variant,
            recorded: data.recorded,
            duration_ms: Date.now() - started,
          },
          'exit card relay event recorded'
        );
        return reply.header('Cache-Control', 'private, no-store').send(ok(data));
      } catch (err) {
        request.log.warn(
          { err, event: 'growth.exit_card_relay.event_failed', duration_ms: Date.now() - started },
          'exit card relay event persistence failed'
        );
        return reply.status(503).send(fail('EXIT_RELAY_EVENT_UNAVAILABLE', '事件记录暂不可用'));
      }
    }
  );
}
