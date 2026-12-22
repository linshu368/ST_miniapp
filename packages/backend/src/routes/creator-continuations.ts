/**
 * 分享者管理自己的续章（只给本人看接手人数和收益）。
 *
 * GET   /api/creator/continuations                — 我分享的续章（含撤回、下架的）
 * PATCH /api/creator/continuations/:id            — 改标题、简介、封面
 * POST  /api/creator/continuations/:id/withdraw   — 撤回：不再能新接手，已接手的照常聊
 * POST  /api/creator/continuations/:id/republish  — 重新公开
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  fail,
  UpdateContinuationRequestSchema,
  type ListMyContinuationsData,
  type MyContinuationSummary,
  type UpdateContinuationData,
} from '@miniapp/shared';
import { ContinuationError } from '../features/continuations/errors.js';
import {
  badId,
  runContinuationOperation,
  UUID,
  type ContinuationAction,
} from '../features/continuations/http.js';
import { listMyContinuations } from '../features/continuations/queries.js';
import {
  setContinuationStatus,
  updateContinuationProfile,
} from '../features/continuations/repository.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';

const AUTH = { preHandler: [requireProductAuth] };

/** 改完重新读本人列表取这一张（列表最多 200 张，和「我的创作」同一份数据，不另写一套单张查询）。 */
async function readMine(
  request: FastifyRequest,
  userId: string,
  id: string
): Promise<MyContinuationSummary> {
  const mine = await listMyContinuations(userId, request.log);
  const found = mine.find((item) => item.id === id);
  if (!found) throw new ContinuationError('CONTINUATION_UNAVAILABLE');
  return found;
}

function setStatus(
  request: FastifyRequest,
  reply: FastifyReply,
  action: Extract<ContinuationAction, 'withdraw' | 'republish'>
) {
  if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
  const { id } = request.params as { id: string };
  if (!UUID.test(id)) return badId(reply);
  return runContinuationOperation(request, reply, action, async () => {
    const userId = (await getOrCreateDbUser(request.user!)).id;
    await setContinuationStatus(userId, id, action === 'withdraw' ? 'withdrawn' : 'public');
    const data: UpdateContinuationData = { continuation: await readMine(request, userId, id) };
    return { data, fields: { continuation_id: id } };
  });
}

export default async function creatorContinuationRoutes(app: FastifyInstance) {
  app.get('/api/creator/continuations', AUTH, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    reply.header('Cache-Control', 'private, no-store');
    return runContinuationOperation(request, reply, 'list', async () => {
      const userId = (await getOrCreateDbUser(request.user!)).id;
      const data: ListMyContinuationsData = {
        continuations: await listMyContinuations(userId, request.log),
      };
      return { data };
    });
  });

  app.patch('/api/creator/continuations/:id', AUTH, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return badId(reply);
    const parsed = UpdateContinuationRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send(fail('BAD_REQUEST', '内容不符合要求'));
    return runContinuationOperation(request, reply, 'edit', async () => {
      const userId = (await getOrCreateDbUser(request.user!)).id;
      await updateContinuationProfile({
        userId,
        characterId: id,
        ...(parsed.data.title !== undefined ? { name: parsed.data.title } : {}),
        ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
        ...(parsed.data.cover_asset_id !== undefined
          ? { coverAssetId: parsed.data.cover_asset_id }
          : {}),
      });
      const data: UpdateContinuationData = { continuation: await readMine(request, userId, id) };
      return { data, fields: { continuation_id: id } };
    });
  });

  app.post('/api/creator/continuations/:id/withdraw', AUTH, (request, reply) =>
    setStatus(request, reply, 'withdraw')
  );
  app.post('/api/creator/continuations/:id/republish', AUTH, (request, reply) =>
    setStatus(request, reply, 'republish')
  );
}
