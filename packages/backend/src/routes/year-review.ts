import type { FastifyInstance } from 'fastify';
import { fail, ok, YearReviewEventRequestSchema, type YearReviewEventData } from '@miniapp/shared';
import { requireProductAuth } from '../middleware/product-auth.js';
import { getOrCreateDbUser } from '../lib/user.js';
import {
  USER_MARK_KEYS,
  UserMarksRepository,
} from '../infrastructure/repositories/UserMarksRepository.js';

export default async function yearReviewRoutes(app: FastifyInstance) {
  const marks = new UserMarksRepository();

  // shown 记到账号上，换设备也不再自动浮现；另外两个只留日志，看有多少人点进去、看完。
  app.post(
    '/api/year-review/event',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const body = YearReviewEventRequestSchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send(fail('INVALID_REQUEST', '请求无效'));
      const { action } = body.data;
      try {
        const user = await getOrCreateDbUser(request.user);
        if (action === 'shown') await marks.touch(user.id, USER_MARK_KEYS.yearReview2026Shown);
        request.log.info({ event: 'year_review.event', action }, 'year review event');
        return reply.send(ok<YearReviewEventData>({ recorded: true }));
      } catch (err) {
        request.log.error(
          { err, event: 'year_review.event_failed', action },
          'year review event failed'
        );
        return reply.status(503).send(fail('YEAR_REVIEW_UNAVAILABLE', '暂时无法记录'));
      }
    }
  );
}
