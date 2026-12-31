import {
  PatchAdvancedChatPreferencesSchema,
  PatchAdvancedChatSettingsSchema,
  PutAdvancedChatWorldBookSchema,
  fail,
  ok,
  type GetAdvancedChatViewData,
  type PatchAdvancedChatPreferencesData,
  type PatchAdvancedChatSettingsData,
  type PutAdvancedChatWorldBookData,
} from '@miniapp/shared';
import type { FastifyInstance } from 'fastify';
import {
  readAdvancedChatView,
  saveAdvancedChatPreferences,
  saveAdvancedChatSettings,
  saveAdvancedChatWorldBook,
} from '../features/advanced-chat/repository.js';
import { sendConversationError } from '../features/conversations/index.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';
import { UUID_PATTERN } from './conversation-route-shared.js';

/** 高级卡对话页独有的接口；其余都沿用 conversations。游客能聊公开卡，所以也能用。 */
export default async function advancedChatRoutes(app: FastifyInstance) {
  const options = { preHandler: [requireProductAuth], config: { guestChat: true } };

  app.get('/api/v1/conversations/:id/advanced-view', options, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const sessionId = (request.params as { id?: string }).id;
    if (!sessionId || !UUID_PATTERN.test(sessionId))
      return reply.status(400).send(fail('BAD_REQUEST', '会话 ID 无效'));
    try {
      const user = await getOrCreateDbUser(request.user);
      const view = await readAdvancedChatView(sessionId, user.id);
      return reply.send(ok<GetAdvancedChatViewData>({ view }));
    } catch (error) {
      if (sendConversationError(reply, error)) return;
      throw error;
    }
  });

  app.patch('/api/v1/conversations/:id/advanced-settings', options, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const sessionId = (request.params as { id?: string }).id;
    const body = PatchAdvancedChatSettingsSchema.safeParse(request.body);
    if (!sessionId || !UUID_PATTERN.test(sessionId) || !body.success)
      return reply.status(400).send(fail('BAD_REQUEST', '对话设置无效'));
    try {
      const user = await getOrCreateDbUser(request.user);
      const settings = await saveAdvancedChatSettings({
        sessionId,
        userId: user.id,
        patch: body.data,
      });
      return reply.send(ok<PatchAdvancedChatSettingsData>({ settings }));
    } catch (error) {
      if (sendConversationError(reply, error)) return;
      throw error;
    }
  });

  app.put('/api/v1/conversations/:id/advanced-world-book', options, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const sessionId = (request.params as { id?: string }).id;
    const body = PutAdvancedChatWorldBookSchema.safeParse(request.body);
    if (!sessionId || !UUID_PATTERN.test(sessionId) || !body.success)
      return reply.status(400).send(fail('BAD_REQUEST', '世界书内容无效或太长'));
    try {
      const user = await getOrCreateDbUser(request.user);
      const world_book = await saveAdvancedChatWorldBook({
        sessionId,
        userId: user.id,
        entries: body.data.entries,
      });
      return reply.send(ok<PutAdvancedChatWorldBookData>({ world_book }));
    } catch (error) {
      if (sendConversationError(reply, error)) return;
      throw error;
    }
  });

  app.patch('/api/v1/advanced-chat-preferences', options, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const body = PatchAdvancedChatPreferencesSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send(fail('BAD_REQUEST', '模型参数无效'));
    try {
      const user = await getOrCreateDbUser(request.user);
      const player_params = await saveAdvancedChatPreferences(user.id, body.data);
      return reply.send(ok<PatchAdvancedChatPreferencesData>({ player_params }));
    } catch (error) {
      if (sendConversationError(reply, error)) return;
      throw error;
    }
  });
}
