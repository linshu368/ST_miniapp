import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  PlayerAssistantChatRequestSchema,
  PlayerAssistantHandoffRequestSchema,
  fail,
  ok,
  type PlayerAssistantChatEvent,
  type PlayerAssistantDocData,
  type PlayerAssistantHandoffData,
  type PlayerAssistantManualTreeData,
} from '@miniapp/shared';
import {
  playerAssistantErrorMessage,
  streamPlayerAssistantChat,
} from '../features/player-assistant/chat.js';
import {
  PlayerAssistantHandoffError,
  handoffPlayerAssistantToSupport,
} from '../features/player-assistant/handoff.js';
import {
  getPlayerManual,
  getPlayerManualAssetSvg,
  getPlayerManualDoc,
} from '../features/player-assistant/manual-store.js';
import { requestLogger } from '../lib/logger.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';

interface RateLimiterState {
  active: Set<string>;
  recent: Map<string, number>;
}

function tryAcquireUserLock(state: RateLimiterState, userId: string): boolean {
  if (
    state.active.has(userId) ||
    state.active.size >= 32 ||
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

function beginNdjsonStream(reply: FastifyReply): (event: PlayerAssistantChatEvent) => void {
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
  return (event: PlayerAssistantChatEvent) => {
    if (!reply.raw.destroyed && !reply.raw.writableEnded) {
      reply.raw.write(`${JSON.stringify(event)}\n`);
    }
  };
}

async function handleGetManual(request: FastifyRequest, reply: FastifyReply) {
  const started = Date.now();
  const log = requestLogger(request.log, 'player-assistant');
  try {
    const manual = await getPlayerManual();
    reply.header('Cache-Control', 'private, max-age=180');
    log.biz.info(
      {
        event: 'player.assistant.manual.read',
        sourceKind: manual.sourceKind,
        durationMs: Date.now() - started,
      },
      'Player assistant manual tree read'
    );
    return reply.send(ok<PlayerAssistantManualTreeData>(manual.tree));
  } catch (err) {
    log.sys.error(
      { err, event: 'player.assistant.manual.failed' },
      'Player assistant manual unavailable'
    );
    return reply.code(503).send(fail('SERVICE_UNAVAILABLE', '游玩手册暂时无法加载，请稍后重试'));
  }
}

async function handleGetDoc(request: FastifyRequest, reply: FastifyReply) {
  const docPath = String((request.query as Record<string, unknown> | undefined)?.path ?? '').trim();
  if (!docPath) return reply.code(400).send(fail('BAD_REQUEST', '缺少文档路径'));
  const log = requestLogger(request.log, 'player-assistant');
  try {
    const doc = await getPlayerManualDoc(docPath);
    if (!doc) return reply.code(404).send(fail('NOT_FOUND', '找不到这篇手册文档'));
    reply.header('Cache-Control', 'private, max-age=180');
    return reply.send(ok<PlayerAssistantDocData>(doc));
  } catch (err) {
    log.sys.error(
      { err, event: 'player.assistant.doc.failed', docPath },
      'Player assistant doc read failed'
    );
    return reply.code(503).send(fail('SERVICE_UNAVAILABLE', '文档暂时无法打开，请重试'));
  }
}

async function handleGetAsset(request: FastifyRequest, reply: FastifyReply) {
  const assetPath = String(
    (request.query as Record<string, unknown> | undefined)?.path ?? ''
  ).trim();
  if (!assetPath) return reply.code(400).send(fail('BAD_REQUEST', '缺少图片路径'));
  const log = requestLogger(request.log, 'player-assistant');
  try {
    const svg = await getPlayerManualAssetSvg(assetPath);
    if (!svg) return reply.code(404).send(fail('NOT_FOUND', '找不到这张示意图'));
    reply.header('Content-Type', 'image/svg+xml; charset=utf-8');
    reply.header('Cache-Control', 'public, max-age=300');
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.send(svg);
  } catch (err) {
    log.sys.error(
      { err, event: 'player.assistant.asset.failed', assetPath },
      'Player assistant asset read failed'
    );
    return reply.code(503).send(fail('SERVICE_UNAVAILABLE', '示意图暂时无法加载'));
  }
}

async function handleChatStream(
  limiter: RateLimiterState,
  request: FastifyRequest,
  reply: FastifyReply
) {
  const parsed = PlayerAssistantChatRequestSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply
      .status(400)
      .send(fail('BAD_REQUEST', parsed.error.issues[0]?.message ?? '请检查提问内容'));
  }
  if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', '请先登录'));

  const log = requestLogger(request.log, 'player-assistant');
  let userId: string;
  try {
    userId = (await getOrCreateDbUser(request.user)).id;
  } catch (err) {
    log.sys.error({ err, event: 'player.assistant.auth_user_failed' }, 'User resolve failed');
    return reply.status(503).send(fail('SERVICE_UNAVAILABLE', '暂时没能连上 AI玩法助手，请重试'));
  }

  if (!tryAcquireUserLock(limiter, userId)) {
    return reply.status(429).send(fail('RATE_LIMITED', 'AI玩法助手正在回复上一条，稍等一下哦'));
  }

  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(120_000)]);
  const disconnected = () => abort.abort();
  reply.raw.on('close', disconnected);
  const started = Date.now();
  const send = beginNdjsonStream(reply);

  try {
    const result = await streamPlayerAssistantChat(parsed.data, signal, send);
    log.biz.info(
      {
        event: 'player.assistant.chat.finished',
        page: parsed.data.pageContext?.page ?? 'none',
        turns: parsed.data.messages.length,
        completed: result.completed,
        characters: result.characters,
        winner: result.winner,
        fallbackTrigger: result.trigger,
        primaryModel: result.primaryModel,
        fallbackModel: result.fallbackModel,
        durationMs: Date.now() - started,
      },
      'Player assistant chat finished'
    );
  } catch (err) {
    if (!abort.signal.aborted) {
      log.sys.error(
        {
          err,
          event: 'player.assistant.chat.failed',
          page: parsed.data.pageContext?.page ?? 'none',
          durationMs: Date.now() - started,
        },
        'Player assistant chat failed'
      );
      send({ type: 'error', message: playerAssistantErrorMessage(err) });
    }
  } finally {
    limiter.active.delete(userId);
    abort.abort();
    reply.raw.off('close', disconnected);
    reply.raw.end();
  }
}

async function handleHandoffToSupport(request: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'private, no-store');
  if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', '请先登录'));

  const parsed = PlayerAssistantHandoffRequestSchema.safeParse(request.body);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '请检查转接参数';
    return reply.status(400).send(fail('BAD_REQUEST', message));
  }

  const log = requestLogger(request.log, 'player-assistant');
  const started = Date.now();
  let userId: string;
  try {
    userId = (await getOrCreateDbUser(request.user)).id;
  } catch (err) {
    log.sys.error({ err, event: 'player.assistant.handoff_auth_failed' }, 'Handoff auth failed');
    return reply.status(503).send(fail('SERVICE_UNAVAILABLE', '暂时无法转接人工客服，请稍后重试'));
  }

  try {
    const { data, deduplicated, rounds } = await handoffPlayerAssistantToSupport({
      userId,
      request: parsed.data,
    });
    log.biz.info(
      {
        event: 'player.assistant.handoff.completed',
        page: parsed.data.pageContext?.page ?? 'none',
        rounds,
        deduplicated,
        durationMs: Date.now() - started,
      },
      'Player assistant handed off to human support'
    );
    return reply.send(ok<PlayerAssistantHandoffData>(data));
  } catch (err) {
    if (err instanceof PlayerAssistantHandoffError) {
      log.biz.info(
        {
          event: 'player.assistant.handoff.rejected',
          code: err.code,
          status: err.status,
          durationMs: Date.now() - started,
        },
        'Player assistant handoff rejected'
      );
      return reply.status(err.status).send(fail(err.code, err.message));
    }
    log.sys.error(
      { err, event: 'player.assistant.handoff.failed', durationMs: Date.now() - started },
      'Player assistant handoff failed'
    );
    return reply
      .status(503)
      .send(fail('SERVICE_UNAVAILABLE', '转接人工支持暂时失败，请稍后重试或直接去「人工支持」'));
  }
}

export default async function playerAssistantRoutes(app: FastifyInstance) {
  const limiter: RateLimiterState = { active: new Set(), recent: new Map() };

  // 秘境玩家游玩手册目录树（支持外部目录/远程热更新）
  app.get('/api/player/assistant/manual', { preHandler: [requireProductAuth] }, handleGetManual);

  // 白名单读取单篇手册 Markdown
  app.get('/api/player/assistant/manual/doc', { preHandler: [requireProductAuth] }, handleGetDoc);

  // 公开白名单只读 SVG 图解（兼容 Telegram MiniApp 与 Web <img> 直接加载）
  app.get('/api/player/assistant/manual/asset', handleGetAsset);

  // 游玩AI助手流式问答（NDJSON，0 星尘，仅同步只读配置快照）
  app.post(
    '/api/player/assistant/chat',
    { preHandler: [requireProductAuth], bodyLimit: 256_000 },
    (request, reply) => handleChatStream(limiter, request, reply)
  );

  // 聊满 3 轮后转人工客服（直连 ST_cs_platform 客服通路并同步携带 AI 对话记录）
  app.post(
    '/api/player/assistant/handoff',
    { preHandler: [requireProductAuth], bodyLimit: 256_000 },
    handleHandoffToSupport
  );
}
