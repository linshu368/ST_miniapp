import type { FastifyBaseLogger, FastifyInstance, FastifyReply } from 'fastify';
import {
  CreateCustomReplyStyleRequestSchema,
  deriveCustomReplyStyleName,
  fail,
  ok,
  UpdateCustomReplyStyleRequestSchema,
  type CustomReplyStyleData,
  type DeleteCustomReplyStyleData,
} from '@miniapp/shared';
import {
  UserReplyStyleError,
  UserReplyStylesRepository,
} from '../infrastructure/repositories/UserReplyStylesRepository.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';
import { UUID_PATTERN } from './conversation-route-shared.js';

/**
 * 用户自己加的回复风格。需要登录（不声明 guestChat，Web 游客和改偏好一样不能写）。
 * 日志只记 id、长度、开关，不记标签名和具体要求原文（用户自由文本）。
 */
export default async function customReplyStyleRoutes(app: FastifyInstance) {
  const styles = new UserReplyStylesRepository();

  // @frontend-ready: true
  app.post(
    '/api/v1/custom-reply-styles',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const parsed = CreateCustomReplyStyleRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.status(400).send(fail('BAD_REQUEST', firstIssue(parsed.error.issues)));
      }
      const { instructions } = parsed.data;
      const name = parsed.data.name || deriveCustomReplyStyleName(instructions);

      const dbUser = await getOrCreateDbUser(request.user);
      try {
        const style = await styles.create(dbUser.id, name, instructions);
        request.log.info(
          {
            event: 'reply_style.custom.created',
            styleId: style.id,
            instructionsLength: Array.from(instructions).length,
            nameDerived: !parsed.data.name,
          },
          '新建自己加的回复风格'
        );
        return reply.status(201).send(ok<CustomReplyStyleData>({ style }));
      } catch (error) {
        return sendWriteError(reply, request.log, error, undefined);
      }
    }
  );

  // @frontend-ready: true
  app.patch<{ Params: { id: string } }>(
    '/api/v1/custom-reply-styles/:id',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const { id } = request.params;
      if (!UUID_PATTERN.test(id))
        return reply.status(404).send(fail('NOT_FOUND', '这个标签不存在'));
      const parsed = UpdateCustomReplyStyleRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.status(400).send(fail('BAD_REQUEST', firstIssue(parsed.error.issues)));
      }
      const body = parsed.data;
      const patch: { name?: string; instructions?: string; is_enabled?: boolean } = {};
      if (body.instructions !== undefined) patch.instructions = body.instructions;
      if (body.enabled !== undefined) patch.is_enabled = body.enabled;
      if (body.name !== undefined) {
        // 名字清空 = 取具体要求的开头；所以清空名字时必须同时带上具体要求
        if (body.name) patch.name = body.name;
        else if (body.instructions !== undefined) {
          patch.name = deriveCustomReplyStyleName(body.instructions);
        } else {
          return reply.status(400).send(fail('BAD_REQUEST', '清空标签名时请一并提交具体要求'));
        }
      }

      const dbUser = await getOrCreateDbUser(request.user);
      try {
        const style = await styles.update(dbUser.id, id, patch);
        request.log.info(
          {
            event: 'reply_style.custom.updated',
            styleId: style.id,
            ...(body.instructions !== undefined
              ? { instructionsLength: Array.from(body.instructions).length }
              : {}),
            ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
          },
          '修改自己加的回复风格'
        );
        return reply.send(ok<CustomReplyStyleData>({ style }));
      } catch (error) {
        return sendWriteError(reply, request.log, error, id);
      }
    }
  );

  // @frontend-ready: true
  app.delete<{ Params: { id: string } }>(
    '/api/v1/custom-reply-styles/:id',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const { id } = request.params;
      if (!UUID_PATTERN.test(id))
        return reply.status(404).send(fail('NOT_FOUND', '这个标签不存在'));

      const dbUser = await getOrCreateDbUser(request.user);
      try {
        await styles.softDelete(dbUser.id, id);
        request.log.info(
          { event: 'reply_style.custom.deleted', styleId: id },
          '删除自己加的回复风格'
        );
        return reply.send(ok<DeleteCustomReplyStyleData>({ id }));
      } catch (error) {
        return sendWriteError(reply, request.log, error, id);
      }
    }
  );
}

function firstIssue(issues: ReadonlyArray<{ message: string }>): string {
  return issues[0]?.message ?? '字段无效';
}

/** 超上限、找不到是预期内的拒绝（warn）；其余是数据库或网络故障（error，带 { err }）。 */
function sendWriteError(
  reply: FastifyReply,
  log: FastifyBaseLogger,
  error: unknown,
  styleId: string | undefined
) {
  if (error instanceof UserReplyStyleError) {
    if (error.code === 'limit_reached') {
      log.warn(
        { event: 'reply_style.custom.write_failed', error_code: 'LIMIT_REACHED', styleId },
        '自己加的回复风格已满'
      );
      return reply.status(409).send(fail('CONFLICT', error.message));
    }
    return reply.status(404).send(fail('NOT_FOUND', error.message));
  }
  log.error(
    { event: 'reply_style.custom.write_failed', error_code: 'WRITE_FAILED', styleId, err: error },
    '保存自己加的回复风格失败'
  );
  return reply.status(500).send(fail('INTERNAL_ERROR', '保存失败，请重试'));
}
