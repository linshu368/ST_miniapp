import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAYER_ASSISTANT_HANDOFF_NOTICE } from '@miniapp/shared';

const mocks = vi.hoisted(() => ({
  requireProductAuth: vi.fn(async (request: { user?: unknown }) => {
    request.user = { id: 88, username: 'player_tester', first_name: 'Player' };
  }),
  getOrCreateDbUser: vi.fn(async () => ({ id: '20000000-0000-4000-8000-000000000088' })),
  streamPlayerAssistantChat: vi.fn(),
  callCsService: vi.fn(),
}));

vi.mock('../middleware/product-auth.js', () => ({
  requireProductAuth: mocks.requireProductAuth,
}));
vi.mock('../lib/user.js', () => ({
  getOrCreateDbUser: mocks.getOrCreateDbUser,
}));
vi.mock('../features/player-assistant/chat.js', () => ({
  streamPlayerAssistantChat: mocks.streamPlayerAssistantChat,
  playerAssistantErrorMessage: () => 'AI玩法助手暂时没能回复，请重试',
}));
vi.mock('../lib/cs-service.js', () => ({
  callCsService: mocks.callCsService,
}));

import { resetPlayerAssistantHandoffStateForTest } from '../features/player-assistant/handoff.js';
import playerAssistantRoutes from './player-assistant.js';

describe('playerAssistantRoutes', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.resetAllMocks();
    resetPlayerAssistantHandoffStateForTest();
    mocks.requireProductAuth.mockImplementation(async (request: { user?: unknown }) => {
      request.user = { id: 88, username: 'player_tester', first_name: 'Player' };
    });
    mocks.getOrCreateDbUser.mockResolvedValue({ id: '20000000-0000-4000-8000-000000000088' });
    mocks.callCsService.mockResolvedValue({ status: 201, data: { id: 'cs-msg-1' } });
    app = Fastify();
    await app.register(playerAssistantRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('serves the 5-module player manual tree for authenticated users', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/player/assistant/manual' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.modules).toHaveLength(5);
    expect(body.data.assistant_name).toBe('AI玩法助手');
    expect(body.data.title).toBe('秘境玩家游玩手册');
  });

  it('serves whitelisted docs and SVG assets while rejecting invalid paths', async () => {
    const doc = await app.inject({
      method: 'GET',
      url: '/api/player/assistant/manual/doc?path=02-chat-experience/chat-rescue-playbook.md',
    });
    expect(doc.statusCode).toBe(200);
    expect(doc.json().data.markdown).toContain('急救');

    const badDoc = await app.inject({
      method: 'GET',
      url: '/api/player/assistant/manual/doc?path=../../package.json',
    });
    expect(badDoc.statusCode).toBe(404);

    mocks.requireProductAuth.mockClear();
    const svg = await app.inject({
      method: 'GET',
      url: '/api/player/assistant/manual/asset?path=assets/02-chat-page-anatomy.svg',
    });
    expect(svg.statusCode).toBe(200);
    expect(mocks.requireProductAuth).not.toHaveBeenCalled();
    expect(svg.headers['content-type']).toContain('image/svg+xml');
    expect(svg.headers['x-content-type-options']).toBe('nosniff');
    expect(svg.body).toContain('<svg');
  });

  it('rejects private chat text in strict pageContext and streams NDJSON replies', async () => {
    const leaked = await app.inject({
      method: 'POST',
      url: '/api/player/assistant/chat',
      payload: {
        messages: [{ role: 'user', content: '怎么改回复风格？' }],
        pageContext: {
          page: 'chat',
          pathname: '/chat/char-1',
          privateMessages: ['不应传入私密聊天正文'],
        },
      },
    });
    expect(leaked.statusCode).toBe(400);

    mocks.streamPlayerAssistantChat.mockImplementationOnce(
      async (
        _input: unknown,
        _signal: AbortSignal,
        onEvent: (event: { type: string; text?: string }) => void
      ) => {
        onEvent({ type: 'delta', text: '可以点输入区「自定义」' });
        onEvent({ type: 'delta', text: '写下你的手写要求。' });
        onEvent({ type: 'done' });
        return {
          completed: true,
          characters: 20,
          winner: 'primary',
          trigger: null,
          primaryModel: 'deepseek-v4.1-flash-1017',
          fallbackModel: 'deepseek-v4.1-flash-1017',
        };
      }
    );

    const streamed = await app.inject({
      method: 'POST',
      url: '/api/player/assistant/chat',
      payload: {
        messages: [{ role: 'user', content: '怎么让角色少说教？' }],
        pageContext: {
          page: 'chat',
          pathname: '/chat/char-1',
          modelTier: 'standard',
          hasCustomInstructions: false,
        },
      },
    });
    expect(streamed.statusCode).toBe(200);
    expect(streamed.headers['content-type']).toContain('application/x-ndjson');
    const lines = streamed.body
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(lines).toEqual([
      { type: 'delta', text: '可以点输入区「自定义」' },
      { type: 'delta', text: '写下你的手写要求。' },
      { type: 'done' },
    ]);
  });

  it('gates human handoff behind 3 completed rounds and forwards transcript to CS service', async () => {
    const tooEarly = await app.inject({
      method: 'POST',
      url: '/api/player/assistant/handoff',
      payload: {
        handoff_id: '55555555-5555-4555-8555-555555555555',
        messages: [
          { role: 'user', content: '问题1' },
          { role: 'assistant', content: '回复1' },
          { role: 'user', content: '问题2' },
          { role: 'assistant', content: '回复2' },
        ],
      },
    });
    expect(tooEarly.statusCode).toBe(400);
    expect(mocks.callCsService).not.toHaveBeenCalled();

    const okRes = await app.inject({
      method: 'POST',
      url: '/api/player/assistant/handoff',
      payload: {
        handoff_id: '66666666-6666-4666-8666-666666666666',
        messages: [
          { role: 'user', content: '问题1' },
          { role: 'assistant', content: '回复1' },
          { role: 'user', content: '问题2' },
          { role: 'assistant', content: '回复2' },
          { role: 'user', content: '问题3' },
          { role: 'assistant', content: '回复3' },
        ],
        note: '充值订单没有到账',
        pageContext: { page: 'profile', pathname: '/profile' },
      },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual({
      success: true,
      data: {
        transferred: true,
        notice: PLAYER_ASSISTANT_HANDOFF_NOTICE,
        support_path: '/profile/support',
      },
    });
    expect(mocks.callCsService).toHaveBeenCalledTimes(1);
  });
});
