import type { FastifyInstance } from 'fastify';
import {
  ClaimFeedbackShownRequestSchema,
  RespondFeedbackCampaignsRequestSchema,
  fail,
  ok,
} from '@miniapp/shared';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';
import {
  claimFeedbackShownService,
  FeedbackUserError,
  respondFeedbackCampaignsService,
} from '../features/feedback-campaigns/user-service.js';

export default async function feedbackCampaignRoutes(app: FastifyInstance) {
  app.post(
    '/api/feedback-campaigns/shown',
    { bodyLimit: 4_096, preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const parsed = ClaimFeedbackShownRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .status(400)
          .send(fail('BAD_REQUEST', parsed.error.issues[0]?.message ?? '参数无效'));
      }
      const user = await getOrCreateDbUser(request.user);
      try {
        const data = await claimFeedbackShownService(user.id, parsed.data, request.log);
        return reply.header('Cache-Control', 'private, no-store').send(ok(data));
      } catch (err) {
        if (err instanceof FeedbackUserError) {
          return reply.status(err.statusCode).send(fail(err.code, err.message));
        }
        throw err;
      }
    }
  );

  app.post(
    '/api/feedback-campaigns/respond',
    { bodyLimit: 32_768, preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const parsed = RespondFeedbackCampaignsRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply
          .status(400)
          .send(fail('BAD_REQUEST', parsed.error.issues[0]?.message ?? '提交参数无效'));
      }
      const user = await getOrCreateDbUser(request.user);
      try {
        const data = await respondFeedbackCampaignsService(user.id, parsed.data, request.log);
        return reply.header('Cache-Control', 'private, no-store').send(ok(data));
      } catch (err) {
        if (err instanceof FeedbackUserError) {
          return reply.status(err.statusCode).send(fail(err.code, err.message));
        }
        throw err;
      }
    }
  );
}
