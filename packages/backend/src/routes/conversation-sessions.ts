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
  CreateConversationData,
  CreateConversationRequest,
  DeleteConversationData,
  ListConversationsData,
  UpdateConversationData,
  UpdateConversationRequest,
} from '@miniapp/shared';
import { readCardFormat } from '../features/advanced-chat/repository.js';
import { fail, ok } from '@miniapp/shared';
import type { FastifyInstance } from 'fastify';
import { bindBusinessContext } from '../platform/observability/context.js';
import {
  applyUserPlaceholderToMessages,
  applyUserPlaceholderToSession,
  sendConversationError,
} from '../features/conversations/index.js';
import { enrichSessionsWithCharacterSummary } from '../features/conversations/session-character-summary.js';
import { toChatSession } from '../infrastructure/repositories/ChatSessionRepository.js';
import { readShareView } from '../features/continuations/http.js';
import { isContinuationCard } from '../features/continuations/queries.js';
import { isGuestUser } from '../features/product-auth/types.js';
import { requestLogger } from '../lib/logger.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';

import {
  UUID_PATTERN,
  parsePositiveInt,
  type ConversationRouteRepositories,
} from './conversation-route-shared.js';
import {
  parseListFilters,
  readFolderSummary,
  sendChatFolderError,
} from './conversation-folders.js';

export function registerConversationCreate(
  app: FastifyInstance,
  { sessions, history, settings }: ConversationRouteRepositories
) {
  app.post(
    '/api/v1/conversations',
    { preHandler: [requireProductAuth], config: { guestChat: true } },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

      const body = (request.body ?? {}) as Partial<CreateConversationRequest>;
      const characterId = body.character_id;
      if (typeof characterId !== 'string' || !UUID_PATTERN.test(characterId)) {
        return reply.status(400).send(fail('BAD_REQUEST', '角色卡 ID 无效'));
      }

      const log = requestLogger(request.log, 'conversations');
      bindBusinessContext({ character_id: characterId });
      // 接手续章要先注册：游客只能看详情（只在游客时多查一次，账号用户不多一轮往返）。
      if (isGuestUser(request.user) && (await isContinuationCard(characterId)))
        return reply.status(403).send(fail('ACCOUNT_REQUIRED', '注册后就能接着玩'));
      const dbUser = await getOrCreateDbUser(request.user);
      try {
        const [created, displayName, cardFormat] = await Promise.all([
          sessions.createSession(dbUser.id, characterId),
          settings.getStoryName(dbUser.id),
          readCardFormat(characterId),
        ]);
        bindBusinessContext({ session_id: created.session.id });
        // 续章上新开对话 = 重新接手：消息是公开的那几轮，按会话读出来（和打开会话看到的一致）。
        // 分享条件一起带上：前端拿这份当会话缓存，不带的话分享图标要等第一轮发完才冒出来。
        const [messages, share] = await Promise.all([
          created.session.continuation_fork
            ? history
                .listMessages(created.session.id, '', { userId: dbUser.id })
                .then((page) => page.messages)
            : created.messages,
          readShareView(request, dbUser.id, created.session.id),
        ]);
        log.biz.info(
          {
            event: 'conversation.session.created',
            userId: dbUser.id,
            sessionId: created.session.id,
            characterId,
            mode: created.session.continuation_fork ? 'continuation_fork' : 'new',
          },
          '用户新建会话'
        );
        return reply.send(
          ok<CreateConversationData>({
            session: {
              ...applyUserPlaceholderToSession(toChatSession(created.session), displayName),
              card_format: cardFormat,
            },
            messages: applyUserPlaceholderToMessages(messages, displayName),
            ...(share ? { continuation_share: share } : {}),
          })
        );
      } catch (error) {
        if (sendConversationError(reply, error)) return;
        log.sys.error(
          {
            event: 'conversation.session.create_failed',
            err: error,
            userId: dbUser.id,
            characterId,
          },
          '新建会话失败'
        );
        return reply.status(500).send(fail('INTERNAL_ERROR', '新建会话失败'));
      }
    }
  );
}

export function registerConversationList(
  app: FastifyInstance,
  {
    sessions,
    settings,
    folders,
  }: Pick<ConversationRouteRepositories, 'sessions' | 'settings' | 'folders'>
) {
  app.get(
    '/api/v1/conversations',
    { preHandler: [requireProductAuth], config: { guestChat: true } },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

      const query = request.query as Record<string, string | undefined>;
      if (query.character_id !== undefined && !UUID_PATTERN.test(query.character_id)) {
        return reply.status(400).send(fail('BAD_REQUEST', '角色卡 ID 无效'));
      }
      const filters = parseListFilters(query);
      if (!filters) return reply.status(400).send(fail('BAD_REQUEST', '筛选条件无效'));

      const dbUser = await getOrCreateDbUser(request.user);
      const offset = parsePositiveInt(query.offset);
      // 只有对话页首页显式要汇总；大厅「聊过」标记等其他列表调用不多查一次库。
      const wantsSummary = query.summary === '1' && !query.character_id && !offset;
      const [{ sessions: rows, total }, displayName, folderSummary] = await Promise.all([
        sessions.listSessions(dbUser.id, {
          characterId: query.character_id,
          limit: parsePositiveInt(query.limit),
          offset,
          ...filters,
        }),
        settings.getStoryName(dbUser.id),
        wantsSummary ? readFolderSummary(folders, dbUser.id, request.log) : null,
      ]);

      const baseSessions = rows.map((row) =>
        applyUserPlaceholderToSession(toChatSession(row), displayName)
      );
      const enriched = await enrichSessionsWithCharacterSummary(baseSessions, request.log);
      return reply.send(
        ok<ListConversationsData>({
          sessions: enriched,
          total,
          ...(folderSummary ? { folder_summary: folderSummary } : {}),
        })
      );
    }
  );
}

export function registerConversationUpdate(
  app: FastifyInstance,
  { sessions, history, settings }: ConversationRouteRepositories
) {
  app.patch(
    '/api/v1/conversations/:id',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

      const sessionId = (request.params as { id?: string }).id;
      if (!sessionId || !UUID_PATTERN.test(sessionId)) {
        return reply.status(400).send(fail('BAD_REQUEST', '会话 ID 无效'));
      }

      const body = (request.body ?? {}) as Partial<UpdateConversationRequest>;
      const hasTitle = 'title' in body;
      // null 是有意义的取值（恢复为角色名），所以只挡非字符串的非 null
      if (hasTitle && body.title !== null && typeof body.title !== 'string') {
        return reply.status(400).send(fail('BAD_REQUEST', '会话标题无效'));
      }
      if (body.pinned !== undefined && typeof body.pinned !== 'boolean') {
        return reply.status(400).send(fail('BAD_REQUEST', '置顶状态无效'));
      }
      const hasFolder = 'folder_id' in body;
      if (
        hasFolder &&
        body.folder_id !== null &&
        (typeof body.folder_id !== 'string' || !UUID_PATTERN.test(body.folder_id))
      ) {
        return reply.status(400).send(fail('BAD_REQUEST', '分组无效'));
      }
      if (!hasTitle && body.pinned === undefined && !hasFolder) {
        return reply.status(400).send(fail('BAD_REQUEST', '没有需要更新的字段'));
      }

      const dbUser = await getOrCreateDbUser(request.user);
      try {
        const [session, displayName] = await Promise.all([
          sessions.updateSession(sessionId, dbUser.id, {
            ...(hasTitle ? { title: body.title ?? null } : {}),
            ...(body.pinned === undefined ? {} : { pinned: body.pinned }),
            ...(hasFolder ? { folderId: body.folder_id ?? null } : {}),
          }),
          settings.getStoryName(dbUser.id),
        ]);
        return reply.send(
          ok<UpdateConversationData>({
            session: applyUserPlaceholderToSession(toChatSession(session), displayName),
          })
        );
      } catch (error) {
        if (sendConversationError(reply, error) || sendChatFolderError(reply, error)) return;
        throw error;
      }
    }
  );
}

export function registerConversationDelete(
  app: FastifyInstance,
  { sessions, history, settings }: ConversationRouteRepositories
) {
  app.delete(
    '/api/v1/conversations/:id',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

      const sessionId = (request.params as { id?: string }).id;
      if (!sessionId || !UUID_PATTERN.test(sessionId)) {
        return reply.status(400).send(fail('BAD_REQUEST', '会话 ID 无效'));
      }

      const dbUser = await getOrCreateDbUser(request.user);
      try {
        await sessions.softDelete(sessionId, dbUser.id);
        return reply.send(ok<DeleteConversationData>({ id: sessionId }));
      } catch (error) {
        if (sendConversationError(reply, error)) return;
        throw error;
      }
    }
  );

  // ── 生成（SSE）────────────────────────────────────────────────────────────
}
