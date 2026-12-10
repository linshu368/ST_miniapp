import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  CreatorAssistantChatRequestSchema,
  type CreatorAssistantChatEvent,
  type CreatorAssistantDocData,
  type CreatorAssistantManualTreeData,
  fail,
  ok,
} from '@miniapp/shared';
import {
  assistantErrorMessage,
  streamCreatorAssistantChat,
} from '../features/creator-assistant/chat.js';
import {
  getCreatorManual,
  getCreatorManualAssetSvg,
  getCreatorManualDoc,
} from '../features/creator-assistant/manual-store.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';

interface RateLimiterState {
  active: Set<string>;
  recent: Map<string, number>;
}

function tryAcquireUserLock(state: RateLimiterState, userId: string): boolean {
  if (
    state.active.has(userId) ||
    state.active.size >= 24 ||
    Date.now() - (state.recent.get(userId) ?? 0) < 2000
  ) {
    return false;
  }
  if (state.recent.size >= 5000) {
    const key = state.recent.keys().next().value;
    if (key) state.recent.delete(key);
  }
  state.recent.set(userId, Date.now());
  state.active.add(userId);
  return true;
}

function beginNdjsonStream(reply: FastifyReply): (event: CreatorAssistantChatEvent) => void {
  reply.hijack();
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(reply.getHeaders())) {
    if (value !== undefined) headers[name] = Array.isArray(value) ? value : String(value);
  }
  reply.raw.writeHead(200, {
    ...headers,
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Accel-Buffering': 'no',
  });
  reply.raw.flushHeaders();
  return (event: CreatorAssistantChatEvent) => {
    if (!reply.raw.destroyed && !reply.raw.writableEnded) {
      reply.raw.write(`${JSON.stringify(event)}\n`);
    }
  };
}

async function handleGetManual(request: FastifyRequest, reply: FastifyReply) {
  const started = Date.now();
  try {
    const manual = await getCreatorManual();
    reply.header('Cache-Control', 'private, max-age=180');
    request.log.info(
      {
        event: 'creator.assistant.manual.read',
        sourceKind: manual.sourceKind,
        durationMs: Date.now() - started,
      },
      'Creator assistant manual tree read'
    );
    return reply.send(ok<CreatorAssistantManualTreeData>(manual.tree));
  } catch (err) {
    request.log.warn(
      { err, event: 'creator.assistant.manual.failed' },
      'Creator assistant manual unavailable'
    );
    return reply.code(503).send(fail('SERVICE_UNAVAILABLE', '创作手册暂时无法加载，请稍后重试'));
  }
}

async function handleGetDoc(request: FastifyRequest, reply: FastifyReply) {
  const docPath = String((request.query as Record<string, unknown> | undefined)?.path ?? '').trim();
  if (!docPath) return reply.code(400).send(fail('BAD_REQUEST', '缺少文档路径'));
  try {
    const doc = await getCreatorManualDoc(docPath);
    if (!doc) return reply.code(404).send(fail('NOT_FOUND', '找不到这篇手册文档'));
    reply.header('Cache-Control', 'private, max-age=180');
    return reply.send(ok<CreatorAssistantDocData>(doc));
  } catch (err) {
    request.log.warn(
      { err, event: 'creator.assistant.doc.failed', docPath },
      'Creator assistant doc read failed'
    );
    return reply.code(503).send(fail('SERVICE_UNAVAILABLE', '文档暂时无法打开，请重试'));
  }
}

async function handleGetAsset(request: FastifyRequest, reply: FastifyReply) {
  const assetPath = String(
    (request.query as Record<string, unknown> | undefined)?.path ?? ''
  ).trim();
  if (!assetPath) return reply.code(400).send(fail('BAD_REQUEST', '缺少图片路径'));
  try {
    const svg = await getCreatorManualAssetSvg(assetPath);
    if (!svg) return reply.code(404).send(fail('NOT_FOUND', '找不到这张示意图'));
    reply.header('Content-Type', 'image/svg+xml; charset=utf-8');
    reply.header('Cache-Control', 'public, max-age=300');
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(svg);
  } catch (err) {
    request.log.warn(
      { err, event: 'creator.assistant.asset.failed', assetPath },
      'Creator assistant asset read failed'
    );
    return reply.code(503).send(fail('SERVICE_UNAVAILABLE', '示意图暂时无法加载'));
  }
}

async function handleChatStream(
  limiter: RateLimiterState,
  request: FastifyRequest,
  reply: FastifyReply
) {
  const parsed = CreatorAssistantChatRequestSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply
      .status(400)
      .send(fail('BAD_REQUEST', parsed.error.issues[0]?.message ?? '请检查提问内容'));
  }
  if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', '请先登录'));

  let userId: string;
  try {
    userId = (await getOrCreateDbUser(request.user)).id;
  } catch (err) {
    request.log.warn({ err, event: 'creator.assistant.auth_user_failed' }, 'User resolve failed');
    return reply.status(503).send(fail('SERVICE_UNAVAILABLE', '暂时没能连上写卡助手，请重试'));
  }

  if (!tryAcquireUserLock(limiter, userId)) {
    return reply.status(429).send(fail('RATE_LIMITED', '写卡助手正在回复上一条，稍等一下哦'));
  }

  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(120_000)]);
  const disconnected = () => abort.abort();
  reply.raw.on('close', disconnected);
  const started = Date.now();
  const send = beginNdjsonStream(reply);

  try {
    const result = await streamCreatorAssistantChat(parsed.data, signal, send);
    request.log.info(
      {
        event: 'creator.assistant.chat.finished',
        page: parsed.data.pageContext?.page ?? 'none',
        hasDraft: Boolean(parsed.data.pageContext?.draft),
        turns: parsed.data.messages.length,
        completed: result.completed,
        characters: result.characters,
        winner: result.winner,
        fallbackTrigger: result.trigger,
        primaryModel: result.primaryModel,
        fallbackModel: result.fallbackModel,
        promptSource: result.promptSource,
        promptVersion: result.promptVersion,
        durationMs: Date.now() - started,
      },
      'Creator assistant chat finished'
    );
  } catch (err) {
    if (!abort.signal.aborted) {
      request.log.warn(
        {
          err,
          event: 'creator.assistant.chat.failed',
          page: parsed.data.pageContext?.page ?? 'none',
          durationMs: Date.now() - started,
        },
        'Creator assistant chat failed'
      );
      send({ type: 'error', message: assistantErrorMessage(err) });
    }
  } finally {
    limiter.active.delete(userId);
    abort.abort();
    reply.raw.off('close', disconnected);
    reply.raw.end();
  }
}

export default async function creatorAssistantRoutes(app: FastifyInstance) {
  const limiter: RateLimiterState = { active: new Set(), recent: new Map() };

  // @frontend-ready: true — 角色卡创作手册目录树（支持外部热更新）
  app.get('/api/creator/assistant/manual', { preHandler: [requireProductAuth] }, handleGetManual);

  // @frontend-ready: true — 白名单读取单篇手册 Markdown
  app.get('/api/creator/assistant/manual/doc', { preHandler: [requireProductAuth] }, handleGetDoc);

  // @frontend-ready: true — 公开白名单只读 SVG 图解（兼容 Telegram MiniApp 与 Web <img> 直接加载）
  app.get('/api/creator/assistant/manual/asset', handleGetAsset);

  // @frontend-ready: true — 写卡助手流式问答（NDJSON，不扣星尘，支持同步当前页面草稿）
  app.post(
    '/api/creator/assistant/chat',
    { preHandler: [requireProductAuth], bodyLimit: 1_000_000 },
    (request, reply) => handleChatStream(limiter, request, reply)
  );
}
