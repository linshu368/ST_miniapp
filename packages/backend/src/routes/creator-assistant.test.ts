import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireProductAuth: vi.fn(async (request: { user?: unknown }) => {
    request.user = { id: 42, username: 'creator_tester', first_name: 'Tester' };
  }),
  getOrCreateDbUser: vi.fn(async () => ({ id: '10000000-0000-4000-8000-000000000042' })),
  streamCreatorAssistantChat: vi.fn(),
}));

vi.mock('../middleware/product-auth.js', () => ({
  requireProductAuth: mocks.requireProductAuth,
}));
vi.mock('../lib/user.js', () => ({
  getOrCreateDbUser: mocks.getOrCreateDbUser,
}));
vi.mock('../features/creator-assistant/chat.js', () => ({
  streamCreatorAssistantChat: mocks.streamCreatorAssistantChat,
  assistantErrorMessage: () => '写卡助手暂时没能回复，请重试',
}));

import creatorAssistantRoutes from './creator-assistant.js';

describe('creatorAssistantRoutes', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.resetAllMocks();
    mocks.requireProductAuth.mockImplementation(async (request: { user?: unknown }) => {
      request.user = { id: 42, username: 'creator_tester', first_name: 'Tester' };
    });
    mocks.getOrCreateDbUser.mockResolvedValue({ id: '10000000-0000-4000-8000-000000000042' });
    app = Fastify();
    await app.register(creatorAssistantRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('serves the 10-module manual tree for authenticated creators', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/creator/assistant/manual' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.success).toBe(true);
    expect(body.data.modules).toHaveLength(10);
    expect(body.data.assistant_name).toBe('写卡助手');
    expect(body.data.updated_at).toBeTruthy();
  });

  it('serves whitelisted docs (including rag_include=false) and rejects path traversal', async () => {
    const valid = await app.inject({
      method: 'GET',
      url: '/api/creator/assistant/manual/doc?path=03-background-and-preset/official-preset-templates.md',
    });
    expect(valid.statusCode).toBe(200);
    expect(valid.json().data.markdown).toContain('活的世界与真实因果');

    const traversal = await app.inject({
      method: 'GET',
      url: '/api/creator/assistant/manual/doc?path=../../package.json',
    });
    expect(traversal.statusCode).toBe(404);

    const missing = await app.inject({
      method: 'GET',
      url: '/api/creator/assistant/manual/doc',
    });
    expect(missing.statusCode).toBe(400);
  });

  it('serves whitelisted SVG assets without auth and blocks non-whitelisted paths', async () => {
    const svg = await app.inject({
      method: 'GET',
      url: '/api/creator/assistant/manual/asset?path=assets/05-status-bar-10-styles.svg',
    });
    expect(svg.statusCode).toBe(200);
    expect(mocks.requireProductAuth).not.toHaveBeenCalled();
    expect(svg.headers['content-type']).toContain('image/svg+xml');
    expect(svg.headers['x-content-type-options']).toBe('nosniff');
    expect(svg.body).toContain('<svg');

    const bad = await app.inject({
      method: 'GET',
      url: '/api/creator/assistant/manual/asset?path=../manifest.json',
    });
    expect(bad.statusCode).toBe(404);
  });

  it('validates chat payloads and streams NDJSON responses', async () => {
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/creator/assistant/chat',
      payload: { messages: [] },
    });
    expect(invalid.statusCode).toBe(400);

    mocks.streamCreatorAssistantChat.mockImplementationOnce(
      async (
        _input: unknown,
        _signal: AbortSignal,
        onEvent: (event: { type: string; text?: string }) => void
      ) => {
        onEvent({ type: 'delta', text: '你现在还差' });
        onEvent({ type: 'delta', text: '封面和开场白。' });
        onEvent({ type: 'done' });
        return {
          completed: true,
          characters: 11,
          winner: 'primary',
          trigger: null,
          primaryModel: 'deepseek-v4.1-flash-1017',
          fallbackModel: 'deepseek-v4.1-flash-1017',
          promptSource: 'manual_fallback',
          promptVersion: null,
        };
      }
    );

    const streamed = await app.inject({
      method: 'POST',
      url: '/api/creator/assistant/chat',
      payload: {
        messages: [{ role: 'user', content: '我这张卡为啥发不了？' }],
        pageContext: {
          page: 'editor_new',
          pathname: '/creation/characters/new',
          missingFields: ['封面', '开场白'],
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
      { type: 'delta', text: '你现在还差' },
      { type: 'delta', text: '封面和开场白。' },
      { type: 'done' },
    ]);
  });

  it('allows up to 20 rounds (40 messages) and rejects 41 messages', async () => {
    const buildHistory = (count: number) =>
      Array.from({ length: count }, (_, idx) => ({
        role: idx === count - 1 || idx % 2 === 0 ? ('user' as const) : ('assistant' as const),
        content: `msg-${idx + 1}`,
      }));

    const tooMany = await app.inject({
      method: 'POST',
      url: '/api/creator/assistant/chat',
      payload: { messages: buildHistory(41) },
    });
    expect(tooMany.statusCode).toBe(400);

    mocks.streamCreatorAssistantChat.mockImplementationOnce(
      async (
        _input: unknown,
        _signal: AbortSignal,
        onEvent: (event: { type: string; text?: string }) => void
      ) => {
        onEvent({ type: 'delta', text: 'ok' });
        onEvent({ type: 'done' });
        return {
          completed: true,
          characters: 2,
          winner: 'primary',
          trigger: null,
          primaryModel: 'deepseek-v4.1-flash-1017',
          fallbackModel: 'deepseek-v4.1-flash-1017',
          promptSource: 'manual_fallback',
          promptVersion: null,
        };
      }
    );

    const atLimit = await app.inject({
      method: 'POST',
      url: '/api/creator/assistant/chat',
      payload: { messages: buildHistory(40) },
    });
    expect(atLimit.statusCode).toBe(200);
  });
});
