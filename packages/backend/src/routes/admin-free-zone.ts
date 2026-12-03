import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodError } from 'zod';
import {
  AdminFreeChatExtendRequestSchema,
  AdminFreeZoneDelistNowRequestSchema,
  AdminFreeZoneListNowRequestSchema,
  AdminFreeZonePinRequestSchema,
  fail,
  ok,
} from '@miniapp/shared';
import { authorizeAdminActor, authorizeAdminOperator } from '../features/admin-access/session.js';
import { loadFreeZoneStatus } from '../features/free-zone/admin-status.js';
import { fetchFreeZoneConfig } from '../features/free-zone/config.js';
import { delistFreeZoneModelNow } from '../features/free-zone/manual-delist.js';
import { FreeZoneListNowError, listFreeZoneModelNow } from '../features/free-zone/manual-list.js';
import { FreeChatExtendError, extendFreeChat } from '../features/free-zone/manual-extend.js';
import { pinFreeZoneModel } from '../features/free-zone/manual-pin.js';

function badParams(reply: FastifyReply, error: ZodError) {
  const issue = error.issues[0];
  return reply
    .status(400)
    .send(
      fail('BAD_REQUEST', `参数不合法：${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`)
    );
}

const LIST_NOW_ERROR_CODES = {
  400: 'BAD_REQUEST',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  502: 'UPSTREAM_UNAVAILABLE',
} as const;

/**
 * 运营平台畅聊：线上状态（只读，viewer 也能用）；手动上架、手动下架、保上（写操作，只有 owner/operator）。
 */
export default async function adminFreeZoneRoutes(app: FastifyInstance) {
  // @frontend-ready: false（只给运营平台 / CLI）
  app.get('/api/admin/free-zone/status', async (request, reply) => {
    if (!(await authorizeAdminOperator(request, reply, 'read'))) return reply;
    return reply.send(ok(await loadFreeZoneStatus(await fetchFreeZoneConfig())));
  });

  // @frontend-ready: false
  app.post('/api/admin/free-zone/list-now', async (request, reply) => {
    if (!(await authorizeAdminOperator(request, reply, 'write'))) return reply;
    const parsed = AdminFreeZoneListNowRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return badParams(reply, parsed.error);
    }
    try {
      const result = await listFreeZoneModelNow({
        candidateId: parsed.data.candidate_id,
        provider: parsed.data.provider,
      });
      request.log.info(
        { kind: 'biz', event: 'admin.free_zone.listed_manually', ...result },
        '运营手动上架畅聊模型'
      );
      return reply.send(ok(result));
    } catch (err) {
      if (!(err instanceof FreeZoneListNowError)) throw err;
      return reply
        .status(err.statusCode)
        .send(fail(LIST_NOW_ERROR_CODES[err.statusCode], err.message));
    }
  });

  // @frontend-ready: false
  app.post('/api/admin/free-zone/delist-now', async (request, reply) => {
    if (!(await authorizeAdminOperator(request, reply, 'write'))) return reply;
    const parsed = AdminFreeZoneDelistNowRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return badParams(reply, parsed.error);
    }
    try {
      const result = await delistFreeZoneModelNow({ candidateId: parsed.data.candidate_id });
      request.log.info(
        { kind: 'biz', event: 'admin.free_zone.delisted_manually', ...result },
        '运营手动下架畅聊模型'
      );
      return reply.send(ok(result));
    } catch (err) {
      if (!(err instanceof FreeZoneListNowError)) throw err;
      return reply
        .status(err.statusCode)
        .send(fail(LIST_NOW_ERROR_CODES[err.statusCode], err.message));
    }
  });

  // @frontend-ready: false
  app.post('/api/admin/free-zone/pin', async (request, reply) => {
    if (!(await authorizeAdminOperator(request, reply, 'write'))) return reply;
    const parsed = AdminFreeZonePinRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return badParams(reply, parsed.error);
    }
    try {
      const result = await pinFreeZoneModel({
        candidateId: parsed.data.candidate_id,
        pinned: parsed.data.pinned,
      });
      request.log.info(
        { kind: 'biz', event: 'admin.free_zone.pin_changed', ...result },
        result.pinned ? '运营保上畅聊模型' : '运营取消保上畅聊模型'
      );
      return reply.send(ok(result));
    } catch (err) {
      if (!(err instanceof FreeZoneListNowError)) throw err;
      return reply
        .status(err.statusCode)
        .send(fail(LIST_NOW_ERROR_CODES[err.statusCode], err.message));
    }
  });

  // @frontend-ready: false
  app.post('/api/admin/free-zone/extend', async (request, reply) => {
    const actor = await authorizeAdminActor(request, reply, 'write');
    if (!actor) return reply;
    const parsed = AdminFreeChatExtendRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return badParams(reply, parsed.error);
    }
    const started = Date.now();
    try {
      const result = await extendFreeChat({
        userRef: parsed.data.user_ref,
        hours: parsed.data.hours,
        reason: parsed.data.reason,
        operator: actor.userId,
        dryRun: parsed.data.dry_run,
      });
      if (!result.dry_run) {
        request.log.info(
          {
            kind: 'biz',
            event: 'admin.free_zone.free_chat_extended',
            extend_hours: result.hours,
            extended: result.current_ends_at !== null,
            starts_at: new Date(result.starts_at).toISOString(),
            ends_at: new Date(result.ends_at).toISOString(),
            duration_ms: Date.now() - started,
          },
          '运营延长用户免费畅聊'
        );
      }
      return reply.send(ok(result));
    } catch (err) {
      if (!(err instanceof FreeChatExtendError)) throw err;
      return reply
        .status(err.statusCode)
        .send(fail(err.statusCode === 404 ? 'NOT_FOUND' : 'BAD_REQUEST', err.message));
    }
  });
}
