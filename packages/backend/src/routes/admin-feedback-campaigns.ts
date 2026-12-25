import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AdminFeedbackCampaignPublishRequestSchema,
  FeedbackDeliveryStatusSchema,
  fail,
  ok,
} from '@miniapp/shared';
import { authorizeAdminActor, authorizeAdminOperator } from '../features/admin-access/session.js';
import {
  AdminFeedbackCampaignError,
  createAdminFeedbackCampaign,
  deleteAdminFeedbackCampaign,
  endAdminFeedbackCampaign,
  getAdminFeedbackCampaign,
  listAdminFeedbackCampaigns,
  listAdminFeedbackDeliveries,
  previewAdminFeedbackCampaign,
  publishAdminFeedbackCampaign,
  updateAdminFeedbackCampaign,
} from '../features/feedback-campaigns/admin-service.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseCampaignId(request: FastifyRequest, reply: FastifyReply): string | null {
  const id = (request.params as { id?: string }).id ?? '';
  if (!UUID_RE.test(id)) {
    reply.status(400).send(fail('BAD_REQUEST', '问卷 ID 格式无效'));
    return null;
  }
  return id;
}

function handleAdminError(
  request: FastifyRequest,
  reply: FastifyReply,
  action: string,
  actorUserId: string,
  campaignId: string | undefined,
  err: unknown
) {
  if (err instanceof AdminFeedbackCampaignError) {
    request.log.warn(
      {
        event: 'admin.feedback_campaign.changed',
        operation: 'admin.feedback_campaign.write',
        action,
        campaign_id: campaignId,
        actor_user_id: actorUserId,
        outcome: 'rejected',
        public_error_code: err.code,
      },
      '运营反馈问卷写操作被拒绝'
    );
    return reply.status(err.statusCode).send(fail(err.code, err.message));
  }
  request.log.error(
    {
      err,
      event: 'admin.feedback_campaign.changed',
      operation: 'admin.feedback_campaign.write',
      action,
      campaign_id: campaignId,
      actor_user_id: actorUserId,
      outcome: 'failed',
      public_error_code: 'INTERNAL_ERROR',
    },
    '运营反馈问卷写操作失败'
  );
  throw err;
}

function registerAdminFeedbackReadRoutes(app: FastifyInstance) {
  app.get('/api/admin/feedback-campaigns', async (request, reply) => {
    if (!(await authorizeAdminOperator(request, reply, 'read'))) return reply;
    const items = await listAdminFeedbackCampaigns();
    return reply.send(ok({ items }));
  });

  app.get('/api/admin/feedback-campaigns/:id', async (request, reply) => {
    if (!(await authorizeAdminOperator(request, reply, 'read'))) return reply;
    const id = parseCampaignId(request, reply);
    if (!id) return reply;
    try {
      const item = await getAdminFeedbackCampaign(id);
      return reply.send(ok(item));
    } catch (err) {
      if (err instanceof AdminFeedbackCampaignError) {
        return reply.status(err.statusCode).send(fail(err.code, err.message));
      }
      throw err;
    }
  });

  app.get('/api/admin/feedback-campaigns/:id/deliveries', async (request, reply) => {
    if (!(await authorizeAdminOperator(request, reply, 'read'))) return reply;
    const id = parseCampaignId(request, reply);
    if (!id) return reply;
    const raw = request.query as {
      status?: unknown;
      q?: unknown;
      cursor?: unknown;
      limit?: unknown;
    };
    let status: z.infer<typeof FeedbackDeliveryStatusSchema> | undefined;
    if (raw.status !== undefined && raw.status !== '') {
      const parsedStatus = FeedbackDeliveryStatusSchema.safeParse(raw.status);
      if (!parsedStatus.success) {
        return reply.status(400).send(fail('BAD_REQUEST', 'status 筛选参数无效'));
      }
      status = parsedStatus.data;
    }
    const cursor = typeof raw.cursor === 'string' && raw.cursor ? raw.cursor : undefined;
    if (cursor && !UUID_RE.test(cursor)) {
      return reply.status(400).send(fail('BAD_REQUEST', 'cursor 格式无效'));
    }
    const parsedLimit = Number(raw.limit ?? 50);
    const limit =
      Number.isInteger(parsedLimit) && parsedLimit >= 1 ? Math.min(parsedLimit, 200) : 50;
    const query = typeof raw.q === 'string' ? raw.q.slice(0, 120) : undefined;
    try {
      const data = await listAdminFeedbackDeliveries({
        campaignId: id,
        status,
        query,
        cursorUserId: cursor,
        limit,
      });
      return reply.send(ok(data));
    } catch (err) {
      if (err instanceof AdminFeedbackCampaignError) {
        return reply.status(err.statusCode).send(fail(err.code, err.message));
      }
      throw err;
    }
  });
}

function registerAdminFeedbackWriteRoutes(app: FastifyInstance) {
  app.post('/api/admin/feedback-campaigns', { bodyLimit: 512_000 }, async (request, reply) => {
    const actor = await authorizeAdminActor(request, reply, 'write');
    if (!actor) return reply;
    try {
      const item = await createAdminFeedbackCampaign(request.body, actor.userId);
      request.log.info(
        {
          event: 'admin.feedback_campaign.changed',
          operation: 'admin.feedback_campaign.write',
          action: 'created',
          campaign_id: item.id,
          target_count: item.target_tg_ids.length + item.target_emails.length,
          reward_credits: item.reward_credits,
          actor_user_id: actor.userId,
          outcome: 'succeeded',
        },
        '运营创建反馈问卷草稿'
      );
      return reply.status(201).send(ok(item));
    } catch (err) {
      return handleAdminError(request, reply, 'created', actor.userId, undefined, err);
    }
  });

  app.put('/api/admin/feedback-campaigns/:id', { bodyLimit: 512_000 }, async (request, reply) => {
    const actor = await authorizeAdminActor(request, reply, 'write');
    if (!actor) return reply;
    const id = parseCampaignId(request, reply);
    if (!id) return reply;
    try {
      const item = await updateAdminFeedbackCampaign(id, request.body);
      request.log.info(
        {
          event: 'admin.feedback_campaign.changed',
          operation: 'admin.feedback_campaign.write',
          action: 'updated',
          campaign_id: item.id,
          target_count: item.target_tg_ids.length + item.target_emails.length,
          reward_credits: item.reward_credits,
          actor_user_id: actor.userId,
          outcome: 'succeeded',
        },
        '运营更新反馈问卷'
      );
      return reply.send(ok(item));
    } catch (err) {
      return handleAdminError(request, reply, 'updated', actor.userId, id, err);
    }
  });

  app.delete('/api/admin/feedback-campaigns/:id', async (request, reply) => {
    const actor = await authorizeAdminActor(request, reply, 'write');
    if (!actor) return reply;
    const id = parseCampaignId(request, reply);
    if (!id) return reply;
    try {
      await deleteAdminFeedbackCampaign(id);
      request.log.info(
        {
          event: 'admin.feedback_campaign.changed',
          operation: 'admin.feedback_campaign.write',
          action: 'deleted',
          campaign_id: id,
          actor_user_id: actor.userId,
          outcome: 'succeeded',
        },
        '运营删除反馈问卷草稿'
      );
      return reply.send(ok({ deleted: true }));
    } catch (err) {
      return handleAdminError(request, reply, 'deleted', actor.userId, id, err);
    }
  });
}

function registerAdminFeedbackLifecycleRoutes(app: FastifyInstance) {
  app.post('/api/admin/feedback-campaigns/:id/preview', async (request, reply) => {
    const actor = await authorizeAdminActor(request, reply, 'read');
    if (!actor) return reply;
    const id = parseCampaignId(request, reply);
    if (!id) return reply;
    try {
      const data = await previewAdminFeedbackCampaign(id);
      return reply.send(ok(data));
    } catch (err) {
      if (err instanceof AdminFeedbackCampaignError) {
        return reply.status(err.statusCode).send(fail(err.code, err.message));
      }
      throw err;
    }
  });

  app.post('/api/admin/feedback-campaigns/:id/publish', async (request, reply) => {
    const actor = await authorizeAdminActor(request, reply, 'write');
    if (!actor) return reply;
    const id = parseCampaignId(request, reply);
    if (!id) return reply;
    const parsed = AdminFeedbackCampaignPublishRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send(fail('BAD_REQUEST', '缺少有效的 expected_fingerprint'));
    }
    try {
      const data = await publishAdminFeedbackCampaign(
        id,
        actor.userId,
        parsed.data.expected_fingerprint
      );
      request.log.info(
        {
          event: 'admin.feedback_campaign.changed',
          operation: 'admin.feedback_campaign.write',
          action: 'published',
          campaign_id: data.campaign_id,
          target_count: data.matched_count,
          actor_user_id: actor.userId,
          outcome: 'succeeded',
        },
        '运营发布反馈问卷'
      );
      return reply.send(ok(data));
    } catch (err) {
      return handleAdminError(request, reply, 'published', actor.userId, id, err);
    }
  });

  app.post('/api/admin/feedback-campaigns/:id/end', async (request, reply) => {
    const actor = await authorizeAdminActor(request, reply, 'write');
    if (!actor) return reply;
    const id = parseCampaignId(request, reply);
    if (!id) return reply;
    try {
      const data = await endAdminFeedbackCampaign(id, actor.userId);
      request.log.info(
        {
          event: 'admin.feedback_campaign.changed',
          operation: 'admin.feedback_campaign.write',
          action: 'ended',
          campaign_id: data.campaign_id,
          actor_user_id: actor.userId,
          outcome: 'succeeded',
        },
        '运营结束反馈问卷'
      );
      return reply.send(ok(data));
    } catch (err) {
      return handleAdminError(request, reply, 'ended', actor.userId, id, err);
    }
  });
}

export default async function adminFeedbackCampaignRoutes(app: FastifyInstance) {
  registerAdminFeedbackReadRoutes(app);
  registerAdminFeedbackWriteRoutes(app);
  registerAdminFeedbackLifecycleRoutes(app);
}
