/**
 * 文风偏好多套（每人最多 10 套，同时用一套；用的那套就是生成时的文风偏好）。
 *
 * GET    /api/v1/prose-presets               — 列表
 * POST   /api/v1/prose-presets               — 新建（第一套自动用上；activate=true 建完就用）
 * PATCH  /api/v1/prose-presets/:id           — 改名字和原文
 * DELETE /api/v1/prose-presets/:id           — 删除（删的是正在用的，文风偏好清空）
 * POST   /api/v1/prose-presets/activate      — 切换用哪套；preset_id 为 null = 都不用
 */
import type { FastifyInstance } from 'fastify';
import {
  ActivateProsePresetRequestSchema,
  fail,
  SaveProsePresetRequestSchema,
  type ListProsePresetsData,
  type SaveProsePresetData,
} from '@miniapp/shared';
import { ContinuationError } from '../features/continuations/errors.js';
import { badId, runContinuationOperation, UUID } from '../features/continuations/http.js';
import { ProsePresetRepository } from '../infrastructure/repositories/ProsePresetRepository.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';

const AUTH = { preHandler: [requireProductAuth] };
const URL = '/api/v1/prose-presets';

export default async function prosePresetRoutes(app: FastifyInstance) {
  const presets = new ProsePresetRepository();

  app.get(URL, AUTH, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    reply.header('Cache-Control', 'private, no-store');
    return runContinuationOperation(request, reply, 'list', async () => {
      const userId = (await getOrCreateDbUser(request.user!)).id;
      const data: ListProsePresetsData = { presets: await presets.list(userId) };
      return { data };
    });
  });

  app.post(URL, AUTH, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const parsed = SaveProsePresetRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send(fail('BAD_REQUEST', '文风偏好不符合要求'));
    return runContinuationOperation(request, reply, 'prose_preset', async () => {
      const userId = (await getOrCreateDbUser(request.user!)).id;
      const preset = await presets.save({ userId, presetId: null, ...parsed.data });
      const data: SaveProsePresetData = { preset };
      return { data };
    });
  });

  app.patch(`${URL}/:id`, AUTH, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return badId(reply);
    const parsed = SaveProsePresetRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send(fail('BAD_REQUEST', '文风偏好不符合要求'));
    return runContinuationOperation(request, reply, 'prose_preset', async () => {
      const userId = (await getOrCreateDbUser(request.user!)).id;
      const preset = await presets.save({ userId, presetId: id, ...parsed.data });
      const data: SaveProsePresetData = { preset };
      return { data };
    });
  });

  app.delete(`${URL}/:id`, AUTH, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const { id } = request.params as { id: string };
    if (!UUID.test(id)) return badId(reply);
    return runContinuationOperation(request, reply, 'prose_preset', async () => {
      const userId = (await getOrCreateDbUser(request.user!)).id;
      if (!(await presets.remove(userId, id)))
        throw new ContinuationError('PROSE_PRESET_NOT_FOUND');
      const data: ListProsePresetsData = { presets: await presets.list(userId) };
      return { data };
    });
  });

  app.post(`${URL}/activate`, AUTH, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const parsed = ActivateProsePresetRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send(fail('BAD_REQUEST', '请求无效'));
    return runContinuationOperation(request, reply, 'prose_preset', async () => {
      const userId = (await getOrCreateDbUser(request.user!)).id;
      await presets.activate(userId, parsed.data.preset_id);
      const data: ListProsePresetsData = { presets: await presets.list(userId) };
      return { data };
    });
  });
}
