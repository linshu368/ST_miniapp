/**
 * backend / routes / conversations.ts
 *
 * 自研引擎对话链路的 REST + SSE（M3b）。方案：docs/ST_remove-MVP实施方案.md §八。
 *
 * 这条链路完全不经过 ST：会话列表直读 DB（替代 ST 的 recent 反代，总方案决策 11），
 * 生成走 M2 组 prompt + M3a 的生成出口，计费与 chat_history 与 ST 链路同一个出口、同一套口径。
 *
 * 鉴权统一用 requireProductAuth（X-Init-Data）；ownership 校验落在仓库层
 * （每个读写都带 user_id 过滤），所以这里不需要先查一次再判归属。
 */

import type {
  CancelConversationTurnData,
  CancelConversationTurnRequest,
  ForkConversationData,
  GetReplyVersionsData,
  SetMessageLikeData,
} from '@miniapp/shared';
import {
  ChangeChatMessageRequestSchema,
  fail,
  ForkConversationRequestSchema,
  ok,
  ReportFirstTokenRequestSchema,
  SetMessageLikeRequestSchema,
} from '@miniapp/shared';
import type { FastifyInstance } from 'fastify';
import { readCardFormat } from '../features/advanced-chat/repository.js';
import {
  applyUserPlaceholderToMessages,
  applyUserPlaceholderToSession,
  sendConversationError,
} from '../features/conversations/index.js';
import { toChatSession } from '../infrastructure/repositories/ChatSessionRepository.js';
import { toChatMessages } from '../infrastructure/repositories/ConversationHistoryRepository.js';
import { GenerationObservationRepository } from '../infrastructure/repositories/GenerationObservationRepository.js';
import { requestLogger } from '../lib/logger.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';

import { receiptDiagnostics } from './conversation-receipt-diagnostics.js';
import { UUID_PATTERN, type ConversationRouteRepositories } from './conversation-route-shared.js';

export function registerConversationCancel(
  app: FastifyInstance,
  { sessions, history, settings }: ConversationRouteRepositories
) {
  app.post(
    '/api/v1/conversations/:id/cancel',
    { preHandler: [requireProductAuth], config: { guestChat: true } },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const sessionId = (request.params as { id?: string }).id;
      const body = (request.body ?? {}) as Partial<CancelConversationTurnRequest>;
      if (
        !sessionId ||
        !UUID_PATTERN.test(sessionId) ||
        typeof body.assistant_message_id !== 'string' ||
        !UUID_PATTERN.test(body.assistant_message_id) ||
        (body.reason !== undefined &&
          body.reason !== 'user_stop' &&
          body.reason !== 'first_token_timeout')
      ) {
        return reply.status(400).send(fail('BAD_REQUEST', '会话或回复 ID 无效'));
      }
      const log = requestLogger(request.log, 'conversations');
      const dbUser = await getOrCreateDbUser(request.user);
      const startedAt = Date.now();
      try {
        await sessions.requireSession(sessionId, dbUser.id);
        const row = await history.cancelTurn(sessionId, body.assistant_message_id, body.reason);
        if (!row) return reply.status(404).send(fail('NOT_FOUND', '回复不存在'));
        if (row.status === 'streaming')
          return reply.status(409).send(fail('CANCEL_PENDING', '正在取消本次回复，请稍后重试'));
        log.biz.info(
          {
            event: 'conversation.turn.cancelled',
            userId: dbUser.id,
            sessionId,
            historyId: row.id,
            status: row.status,
            elapsedMs: Date.now() - startedAt,
          },
          '取消回复请求已收口'
        );
        return reply.send(ok<CancelConversationTurnData>({ message: toChatMessages(row)[1]! }));
      } catch (err) {
        if (sendConversationError(reply, err)) return;
        log.sys.error(
          {
            event: 'conversation.turn.cancel_failed',
            err,
            userId: dbUser.id,
            sessionId,
            elapsedMs: Date.now() - startedAt,
          },
          '取消回复失败'
        );
        return reply.status(500).send(fail('INTERNAL_ERROR', '取消回复失败，请稍后重试'));
      }
    }
  );
}

export function registerConversationFirstToken(
  app: FastifyInstance,
  { sessions, history, settings }: ConversationRouteRepositories
) {
  app.post(
    '/api/v1/conversations/:id/first-token',
    { preHandler: [requireProductAuth], config: { guestChat: true } },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const sessionId = (request.params as { id?: string }).id;
      const parsed = ReportFirstTokenRequestSchema.safeParse(request.body);
      if (!sessionId || !UUID_PATTERN.test(sessionId) || !parsed.success)
        return reply.status(400).send(fail('BAD_REQUEST', '首 token 观测字段无效'));
      const diagnostic = receiptDiagnostics(requestLogger(request.log, 'conversations').sys);
      try {
        const dbUser = await diagnostic.measure('identity', () => getOrCreateDbUser(request.user!));
        const recorded = await diagnostic.measure('first_token', () =>
          new GenerationObservationRepository().report(dbUser.id, sessionId, parsed.data)
        );
        diagnostic.success(recorded);
        return reply.send(ok({ recorded }));
      } catch (err) {
        diagnostic.failure();
        throw err;
      }
    }
  );
}

export function registerConversationLike(
  app: FastifyInstance,
  { sessions, history, settings }: ConversationRouteRepositories
) {
  app.put(
    '/api/v1/conversations/:id/messages/:messageId/like',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const { id: sessionId, messageId } = request.params as { id?: string; messageId?: string };
      const parsed = SetMessageLikeRequestSchema.safeParse(request.body);
      if (
        !sessionId ||
        !UUID_PATTERN.test(sessionId) ||
        !messageId ||
        !UUID_PATTERN.test(messageId) ||
        !parsed.success
      ) {
        return reply.status(400).send(fail('BAD_REQUEST', '会话、回复或点赞状态无效'));
      }
      const log = requestLogger(request.log, 'conversations');
      const startedAt = Date.now();
      const dbUser = await getOrCreateDbUser(request.user);
      try {
        const result = await history.setMessageLike({
          userId: dbUser.id,
          sessionId,
          messageId,
          liked: parsed.data.liked,
        });
        log.biz.info(
          {
            event: 'conversation.reply.like_updated',
            userId: dbUser.id,
            sessionId,
            messageId,
            liked: result.liked,
            elapsedMs: Date.now() - startedAt,
          },
          '回复点赞已更新'
        );
        return reply.send(ok<SetMessageLikeData>(result));
      } catch (err) {
        if (sendConversationError(reply, err)) return;
        log.sys.error(
          {
            event: 'conversation.reply.like_failed',
            userId: dbUser.id,
            sessionId,
            messageId,
            elapsedMs: Date.now() - startedAt,
          },
          '回复点赞更新失败'
        );
        return reply.status(500).send(fail('INTERNAL_ERROR', '点赞状态暂未保存，请重试'));
      }
    }
  );

  // ── 会话 CRUD ─────────────────────────────────────────────────────────────
}

export function registerConversationBranch(
  app: FastifyInstance,
  { sessions, history, settings }: ConversationRouteRepositories
) {
  app.post(
    '/api/v1/conversations/:id/branch',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const sourceSessionId = (request.params as { id?: string }).id;
      const parsed = ForkConversationRequestSchema.safeParse(request.body);
      if (!sourceSessionId || !UUID_PATTERN.test(sourceSessionId) || !parsed.success) {
        return reply.status(400).send(fail('BAD_REQUEST', '分支会话或回复 ID 无效'));
      }
      const log = requestLogger(request.log, 'conversations');
      const startedAt = Date.now();
      const dbUser = await getOrCreateDbUser(request.user);
      try {
        // The RPC owns authorization and idempotency together: a retry may recover
        // an already-created branch even after its original conversation was deleted.
        const [branched, displayName] = await Promise.all([
          sessions.forkSession({
            userId: dbUser.id,
            sourceSessionId,
            messageId: parsed.data.message_id,
            requestId: parsed.data.request_id,
          }),
          settings.getStoryName(dbUser.id),
        ]);
        const openingMessage = await sessions.getCharacterFirstMes(
          branched.character_id,
          dbUser.id,
          branched.id
        );
        const page = await history.listMessages(branched.id, openingMessage, { userId: dbUser.id });
        log.biz.info(
          {
            event: 'conversation.session.branched',
            userId: dbUser.id,
            sourceSessionId,
            sessionId: branched.id,
            inheritedTurns: branched.branch_inherited_turns,
            elapsedMs: Date.now() - startedAt,
          },
          '已开启对话分支'
        );
        return reply.send(
          ok<ForkConversationData>({
            session: applyUserPlaceholderToSession(toChatSession(branched), displayName),
            messages: applyUserPlaceholderToMessages(page.messages, displayName),
            has_more: page.hasMore,
          })
        );
      } catch (err) {
        if (sendConversationError(reply, err)) return;
        log.sys.error(
          {
            event: 'conversation.session.branch_failed',
            // Repository errors can contain upstream details. Branch logs only
            // retain identifiers and timing, never history or a database payload.
            userId: dbUser.id,
            sourceSessionId,
            elapsedMs: Date.now() - startedAt,
          },
          '开启对话分支失败'
        );
        return reply.status(500).send(fail('INTERNAL_ERROR', '分支暂未打开，请重试'));
      }
    }
  );
}

export function registerConversationEditMessage(
  app: FastifyInstance,
  { sessions, history, settings }: ConversationRouteRepositories
) {
  app.patch(
    '/api/v1/conversations/:id/messages/:messageId',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const { id: sessionId, messageId } = request.params as { id: string; messageId: string };
      const parsed = ChangeChatMessageRequestSchema.safeParse(request.body);
      if (!UUID_PATTERN.test(sessionId) || !UUID_PATTERN.test(messageId) || !parsed.success)
        return reply.status(400).send(fail('BAD_REQUEST', '消息修改内容无效'));
      const dbUser = await getOrCreateDbUser(request.user);
      const startedAt = Date.now();
      try {
        const data = await history.changeMessage({
          userId: dbUser.id,
          sessionId,
          messageId,
          body: parsed.data,
          editsWholeReply: async (id) => (await readCardFormat(id)) === 'advanced',
        });
        request.log.info(
          {
            event: 'conversation.message.changed',
            sessionId,
            messageId,
            role: parsed.data.role,
            action: parsed.data.action,
            deleteFollowing: parsed.data.action === 'edit' && parsed.data.delete_following,
            elapsedMs: Date.now() - startedAt,
          },
          '消息已修改'
        );
        return reply.send(ok(data));
      } catch (err) {
        if (sendConversationError(reply, err)) return;
        // Raw database errors may contain user text in constraint details.
        request.log.error(
          {
            event: 'conversation.message.change_failed',
            sessionId,
            messageId,
            elapsedMs: Date.now() - startedAt,
          },
          '消息修改失败'
        );
        return reply.status(500).send(fail('INTERNAL_ERROR', '保存失败，内容已保留，请重试'));
      }
    }
  );
}

/** 重新生成后旧回复还在，玩家左右切换时才读 */
export function registerConversationReplyVersions(
  app: FastifyInstance,
  { history }: ConversationRouteRepositories
) {
  app.get(
    '/api/v1/conversations/:id/messages/:messageId/versions',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const { id: sessionId, messageId } = request.params as { id: string; messageId: string };
      if (!UUID_PATTERN.test(sessionId) || !UUID_PATTERN.test(messageId))
        return reply.status(400).send(fail('BAD_REQUEST', '会话或回复 ID 无效'));
      const dbUser = await getOrCreateDbUser(request.user);
      try {
        const versions = await history.listReplyVersions({
          userId: dbUser.id,
          sessionId,
          messageId,
        });
        return reply.send(ok<GetReplyVersionsData>({ versions }));
      } catch (err) {
        requestLogger(request.log, 'conversations').sys.error(
          { event: 'conversation.reply.versions_failed', err, sessionId, messageId },
          '读取各版回复失败'
        );
        return reply.status(500).send(fail('INTERNAL_ERROR', '读取失败，请重试'));
      }
    }
  );
}
