/**
 * 续章相关路由的统一收口：每个请求一条 event=continuation.operation 日志（action/outcome/耗时/续章 id/轮数），
 * 业务拒绝回对应 4xx 并记 info，其余故障回 503 并记 error { err }。日志不带正文、名字、设定原文。
 */
import { fail, ok, type ConversationContinuationShare } from '@miniapp/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendConversationError } from '../conversations/errors.js';
import { ConversationRepositoryError } from '../../infrastructure/repositories/conversation-errors.js';
import { requestLogger } from '../../lib/logger.js';
import { isGuestUser } from '../product-auth/types.js';
import { ContinuationError } from './errors.js';
import { readShareStatus, toShareView } from './repository.js';

export type ContinuationAction =
  | 'preview'
  | 'list'
  | 'publish'
  | 'adopt'
  | 'withdraw'
  | 'republish'
  | 'edit'
  | 'promote_persona'
  | 'prose_preset'
  | 'badge_tap';

/** 成功时补进日志的字段（都是 id 或数字） */
export interface OperationFields {
  continuation_id?: string;
  base_character_id?: string;
  exposed_turns?: number;
  story_turns?: number;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 路由参数里的 id 格式不对：400，不进数据库。 */
export function badId(reply: FastifyReply) {
  return reply.status(400).send(fail('BAD_REQUEST', 'ID 无效'));
}

export async function runContinuationOperation<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  action: ContinuationAction,
  work: () => Promise<{ data: T; fields?: OperationFields }>
) {
  const log = requestLogger(request.log, 'continuations');
  const started = Date.now();
  const base = { event: 'continuation.operation', operation: 'continuation.request', action };
  try {
    const { data, fields } = await work();
    log.biz.info(
      {
        ...base,
        ...fields,
        outcome: 'succeeded',
        status: '200',
        duration_ms: Date.now() - started,
      },
      '续章操作完成'
    );
    return reply.send(ok(data));
  } catch (err) {
    const duration_ms = Date.now() - started;
    const rejected =
      err instanceof ContinuationError
        ? { status: err.status, code: err.code, message: err.message }
        : null;
    if (rejected) {
      log.biz.info(
        {
          ...base,
          outcome: 'rejected',
          status: String(rejected.status),
          public_error_code: rejected.code,
          duration_ms,
        },
        '续章操作被拒绝'
      );
      return reply.status(rejected.status).send(fail(rejected.code, rejected.message));
    }
    if (err instanceof ConversationRepositoryError) {
      log.biz.info(
        { ...base, outcome: 'rejected', public_error_code: err.code, duration_ms },
        '续章操作被拒绝'
      );
      sendConversationError(reply, err);
      return reply;
    }
    log.sys.error({ ...base, outcome: 'failed', status: '503', duration_ms, err }, '续章操作失败');
    return reply.status(503).send(fail('SERVICE_UNAVAILABLE', '暂时不可用，请稍后重试'));
  }
}

/**
 * 会话数据里带的分享条件（打开会话、新建会话两处）。游客不能分享，不查。
 * 读不到就不出分享入口，不能让它拖垮聊天页（打开会话是热路径）。
 */
export async function readShareView(
  request: FastifyRequest,
  userId: string,
  sessionId: string
): Promise<ConversationContinuationShare | null> {
  if (isGuestUser(request.user)) return null;
  try {
    const row = await readShareStatus(userId, sessionId);
    return row ? toShareView(row) : null;
  } catch (err) {
    requestLogger(request.log, 'continuations').sys.warn(
      { event: 'continuation.share_status.failed', outcome: 'degraded', err },
      '分享条件读取失败，本次不显示分享入口'
    );
    return null;
  }
}
