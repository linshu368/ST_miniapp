import type { GetConversationData } from '@miniapp/shared';
import { fail, ok } from '@miniapp/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { readCardFormat } from '../features/advanced-chat/repository.js';
import { recoverActiveDelivery } from '../features/conversations/active-delivery.js';
import {
  applyUserPlaceholderToMessages,
  applyUserPlaceholderToSession,
  sendConversationError,
} from '../features/conversations/index.js';
import { toChatSession } from '../infrastructure/repositories/ChatSessionRepository.js';
import { readShareView } from '../features/continuations/http.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';
import { detailDiagnostics } from './conversation-detail-diagnostics.js';
import {
  UUID_PATTERN,
  parsePositiveInt,
  type ConversationRouteRepositories,
} from './conversation-route-shared.js';

type Repositories = Pick<ConversationRouteRepositories, 'sessions' | 'settings'> & {
  history: Pick<ConversationRouteRepositories['history'], 'listMessages'>;
};
type DetailQuery = { limit?: string; before_turn_index?: string; read_purpose?: string };

export function registerConversationDetail(app: FastifyInstance, repositories: Repositories) {
  app.get(
    '/api/v1/conversations/:id',
    { preHandler: [requireProductAuth], config: { guestChat: true } },
    (request, reply) => readConversationDetail(request, reply, repositories)
  );
}

async function readConversationDetail(
  request: FastifyRequest,
  reply: FastifyReply,
  repos: Repositories
) {
  if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
  const sessionId = (request.params as { id?: string }).id;
  if (!sessionId || !UUID_PATTERN.test(sessionId))
    return reply.status(400).send(fail('BAD_REQUEST', '会话 ID 无效'));
  const query = request.query as DetailQuery;
  const controller = new AbortController();
  const deadline = setTimeout(
    () => controller.abort(new DOMException('conversation_detail_deadline', 'TimeoutError')),
    8_000
  );
  const diagnostic = detailDiagnostics(
    request.log,
    query.read_purpose,
    query.before_turn_index !== undefined,
    controller.signal
  );
  const closeReason = new DOMException('conversation_detail_connection_closed', 'AbortError');
  const onClose = () => {
    if (!reply.raw.writableEnded) controller.abort(closeReason);
  };
  reply.raw.once('close', onClose);
  try {
    const user = await diagnostic.measure('identity', () => getOrCreateDbUser(request.user!));
    controller.signal.throwIfAborted();
    // 分享续章的条件只在首页带，和会话读取并行；游客不能分享。
    const share =
      query.before_turn_index === undefined
        ? readShareView(request, user.id, sessionId)
        : Promise.resolve(null);
    const { session, page, displayName, cardFormat } = await readOwnedDetail(
      repos,
      sessionId,
      user.id,
      query,
      controller.signal,
      diagnostic
    );
    controller.signal.throwIfAborted();
    const continuationShare = await share;
    const data = await diagnostic.measure(
      'map',
      async (): Promise<GetConversationData> => ({
        session: {
          ...applyUserPlaceholderToSession(toChatSession(session), displayName),
          card_format: cardFormat,
        },
        messages: applyUserPlaceholderToMessages(
          recoverActiveDelivery(page.messages, user.id, sessionId),
          displayName
        ),
        has_more: page.hasMore,
        ...(continuationShare ? { continuation_share: continuationShare } : {}),
      })
    );
    diagnostic.success(data.messages.length, page.diagnostics?.attempts ?? 1);
    return reply.send(ok(data));
  } catch (error) {
    // Only the exact close reason proves caller cancellation; dependency deadlines stay failures.
    const disconnected = controller.signal.aborted && error === closeReason;
    diagnostic.failure(error, disconnected);
    if (disconnected) {
      reply.hijack();
      return;
    }
    if (sendConversationError(reply, error)) return;
    throw error;
  } finally {
    clearTimeout(deadline);
    reply.raw.removeListener('close', onClose);
  }
}

async function readOwnedDetail(
  { sessions, history, settings }: Repositories,
  sessionId: string,
  userId: string,
  query: DetailQuery,
  signal: AbortSignal,
  diagnostic: ReturnType<typeof detailDiagnostics>
) {
  const owner = diagnostic.measure('owner', () => sessions.requireSession(sessionId, userId));
  const names = diagnostic.measure('settings', () => settings.getStoryName(userId));
  const content = owner.then(async (session) => {
    signal.throwIfAborted();
    const opening = diagnostic.measure('opening', () =>
      sessions.getCharacterFirstMes(session.character_id, userId, session.id)
    );
    // The sync job owns stale writes. Keep the persisted status until that job settles it.
    const page = diagnostic.measure('page', () =>
      history.listMessages(sessionId, opening, {
        userId,
        signal,
        limit: parsePositiveInt(query.limit),
        beforeTurnIndex: parsePositiveInt(query.before_turn_index),
      })
    );
    // History can read while role access resolves, but permission still gates the response.
    const [result, , cardFormat] = await Promise.all([
      page,
      opening,
      readCardFormat(session.character_id),
    ]);
    return { session, page: result, cardFormat };
  });
  const [result, displayName] = await Promise.all([content, names]);
  return { ...result, displayName };
}
