/**
 * 运营处理被举报的续章（CLI `continuation get / takedown / restore`）。
 *
 * GET  /api/admin/continuations/:id         — 看一张（含已撤回、已下架的）
 * POST /api/admin/continuations/:id/status  — 下架：已接手的也不能再聊；恢复：公开或撤回状态
 */
import type { FastifyInstance } from 'fastify';
import {
  AdminSetContinuationStatusRequestSchema,
  fail,
  ok,
  type AdminContinuationData,
} from '@miniapp/shared';
import { authorizeAdminActor, authorizeAdminOperator } from '../features/admin-access/session.js';
import { ContinuationError } from '../features/continuations/errors.js';
import { badId, UUID } from '../features/continuations/http.js';
import { readAdminContinuation } from '../features/continuations/queries.js';
import { setContinuationStatus } from '../features/continuations/repository.js';

const NOT_FOUND = fail('NOT_FOUND', '续章不存在');

export default async function adminContinuationRoutes(app: FastifyInstance) {
  // 运营 CLI 专用
  app.get<{ Params: { id: string } }>('/api/admin/continuations/:id', async (request, reply) => {
    if (!(await authorizeAdminOperator(request, reply, 'read'))) return reply;
    if (!UUID.test(request.params.id)) return badId(reply);
    const continuation = await readAdminContinuation(request.params.id);
    if (!continuation) return reply.status(404).send(NOT_FOUND);
    return reply.send(ok<AdminContinuationData>({ continuation }));
  });

  // 运营 CLI 专用
  app.post<{ Params: { id: string } }>(
    '/api/admin/continuations/:id/status',
    async (request, reply) => {
      const actor = await authorizeAdminActor(request, reply, 'write');
      if (!actor) return reply;
      const { id } = request.params;
      if (!UUID.test(id)) return badId(reply);
      const parsed = AdminSetContinuationStatusRequestSchema.safeParse(request.body);
      if (!parsed.success) return reply.status(400).send(fail('BAD_REQUEST', '状态不对'));
      const before = await readAdminContinuation(id);
      if (!before) return reply.status(404).send(NOT_FOUND);
      try {
        await setContinuationStatus(null, id, parsed.data.status);
      } catch (err) {
        if (err instanceof ContinuationError && err.status === 404)
          return reply.status(404).send(NOT_FOUND);
        throw err;
      }
      request.log.info(
        {
          kind: 'biz',
          event: 'admin.continuation.status_changed',
          outcome: 'succeeded',
          characterId: id,
          operator: actor.userId,
          previous_status: before.status,
          status: parsed.data.status,
        },
        '运营修改续章状态'
      );
      const continuation = await readAdminContinuation(id);
      if (!continuation) return reply.status(404).send(NOT_FOUND);
      return reply.send(ok<AdminContinuationData>({ continuation }));
    }
  );
}
