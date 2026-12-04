import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  LikedNovelsQuerySchema,
  NOVEL_LOCKED_ERROR_CODE,
  NOVEL_PRICE_CHANGED_ERROR_CODE,
  NovelFeedQuerySchema,
  SetNovelLikeSchema,
  SetNovelProgressSchema,
  UnlockNovelSchema,
  fail,
  ok,
} from '@miniapp/shared';
import { optionalProductAuth, requireProductAuth } from '../middleware/product-auth.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requestLogger } from '../lib/logger.js';
import { NovelCatalogUnavailableError } from '../features/novels/catalog.js';
import {
  NovelNotFoundError,
  likedNovels,
  novelChapter,
  novelDetail,
  novelFeed,
  saveNovelProgress,
  setNovelLike,
  unlockNovel,
} from '../features/novels/feed.js';
import {
  NovelCreditsInsufficientError,
  NovelLockedError,
  NovelPriceChangedError,
} from '../features/novels/paywall.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 免费书正文不变；下架后客户端最多再缓存一天，可接受。付费书不缓存：权限会变（开通、解锁、会员到期） */
const CHAPTER_CACHE = 'private, max-age=86400';

type Fields = Record<string, string | number | boolean | null>;
type Handler = (
  request: FastifyRequest,
  reply: FastifyReply,
  userId: string,
  fields: Fields
) => Promise<unknown>;
/** 游客可读的接口：userId 为 null 表示 Web 游客（没有点赞、进度，付费书按试读）。 */
type ReadHandler = (
  request: FastifyRequest,
  reply: FastifyReply,
  userId: string | null,
  fields: Fields
) => Promise<unknown>;

/** 统一：鉴权取用户、错误码映射、终态业务日志（只记 ID / 计数 / 耗时，不记正文与搜索词） */
function handle(action: string, run: Handler): ReturnType<typeof handleAny>;
function handle(action: string, run: ReadHandler, guest: true): ReturnType<typeof handleAny>;
function handle(action: string, run: Handler | ReadHandler, guest = false) {
  return handleAny(action, run as ReadHandler, guest);
}

function handleAny(action: string, run: ReadHandler, guest: boolean) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const log = requestLogger(request.log, 'novels');
    const started = performance.now();
    const fields: Fields = {};
    reply.header('Cache-Control', 'private, no-store');
    try {
      if (!request.user) {
        if (!guest) return reply.code(401).send(fail('UNAUTHORIZED', '请重新打开小程序'));
        fields.guest = true;
        return await run(request, reply, null, fields);
      }
      const user = await getOrCreateDbUser(request.user);
      return await run(request, reply, user.id, fields);
    } catch (err) {
      if (err instanceof NovelNotFoundError)
        return reply.code(404).send(fail('NOT_FOUND', '这本书已下架'));
      const rejected = paywallRejection(err);
      if (rejected) {
        fields.public_error_code = rejected.code;
        return reply.code(rejected.status).send(fail(rejected.code, rejected.message));
      }
      if (err instanceof NovelCatalogUnavailableError)
        log.sys.warn({ err, action }, 'novel catalog unavailable');
      else log.sys.error({ err, action }, 'novel request failed');
      return reply.code(503).send(fail('SERVICE_UNAVAILABLE', '暂时没能加载，请稍后重试'));
    } finally {
      log.biz.info(
        {
          event: 'novels.request',
          operation: `novels.${action}`,
          status: reply.statusCode,
          duration_ms: Math.round(performance.now() - started),
          ...fields,
        },
        'novel request'
      );
    }
  };
}

/** 付费墙的业务拒绝（不是故障）：映射成给前端分支用的错误码 */
function paywallRejection(err: unknown): { status: number; code: string; message: string } | null {
  if (err instanceof NovelLockedError)
    return { status: 403, code: NOVEL_LOCKED_ERROR_CODE, message: '开通 VIP 或解锁后继续阅读' };
  if (err instanceof NovelPriceChangedError)
    return {
      status: 409,
      code: NOVEL_PRICE_CHANGED_ERROR_CODE,
      message: `价格已更新为 ${err.credits} 星尘，请再确认一次`,
    };
  if (err instanceof NovelCreditsInsufficientError)
    return { status: 402, code: 'INSUFFICIENT_CREDITS', message: '星尘不够了' };
  return null;
}

function novelId(request: FastifyRequest, reply: FastifyReply, fields: Fields): string | null {
  const { id } = request.params as { id: string };
  if (!UUID.test(id)) {
    reply.code(400).send(fail('BAD_REQUEST', '小说 ID 无效'));
    return null;
  }
  fields.novel_id = id;
  return id;
}

/** 书单、详情、章节：游客也能看（Web 游客模式），点赞、进度、解锁仍要登录。 */
function registerNovelReadRoutes(app: FastifyInstance) {
  const readOptions = { preHandler: [optionalProductAuth] };

  // @frontend-ready: true — per-user daily weighted order (zone free / popular), first page carries continue-reading
  app.get(
    '/api/novels/feed',
    readOptions,
    handle(
      'feed',
      async (request, reply, userId, fields) => {
        const query = NovelFeedQuerySchema.safeParse(request.query);
        if (!query.success) return reply.code(400).send(fail('BAD_REQUEST', '列表参数无效'));
        fields.hasTag = Boolean(query.data.tag);
        fields.hasSearch = Boolean(query.data.q);
        fields.zone = query.data.zone ?? null;
        fields.page_offset = Number(query.data.cursor ?? 0);
        const { data, rankMs } = await novelFeed(userId, query.data);
        fields.rank_ms = Math.round(rankMs * 10) / 10;
        fields.item_count = data.items.length;
        return reply.send(ok(data));
      },
      true
    )
  );

  // @frontend-ready: true — detail sheet: tags, summary, like state, chapter count, progress
  app.get(
    '/api/novels/:id',
    readOptions,
    handle(
      'detail',
      async (request, reply, userId, fields) => {
        const id = novelId(request, reply, fields);
        if (!id) return;
        const novel = await novelDetail(userId, id);
        fields.access = novel.paywall?.access ?? 'free';
        return reply.send(ok({ novel }));
      },
      true
    )
  );

  // @frontend-ready: true — one chapter (≤10k chars) per request; free books client-cacheable, paywalled trimmed to the trial
  app.get(
    '/api/novels/:id/chapters/:no',
    readOptions,
    handle(
      'chapter',
      async (request, reply, userId, fields) => {
        const id = novelId(request, reply, fields);
        if (!id) return;
        const raw = (request.params as { no: string }).no;
        const chapterNo = /^\d{1,6}$/.test(raw) ? Number(raw) : 0;
        if (chapterNo < 1) return reply.code(400).send(fail('BAD_REQUEST', '章节号无效'));
        fields.chapter_no = chapterNo;
        const { chapter, access } = await novelChapter(userId, id, chapterNo);
        fields.access = access ?? 'free';
        fields.body_chars = chapter.paragraphs.reduce((sum, p) => sum + p.length, 0);
        if (chapter.trial) fields.trial_chars = chapter.trial.chars;
        if (!access) reply.header('Cache-Control', CHAPTER_CACHE);
        return reply.send(ok({ chapter }));
      },
      true
    )
  );
}

export default async function novelRoutes(app: FastifyInstance) {
  const options = { preHandler: [requireProductAuth] };
  registerNovelReadRoutes(app);

  // @frontend-ready: true — liked novels for creation › favorites › novels, newest first
  app.get(
    '/api/novels/liked',
    options,
    handle('liked', async (request, reply, userId, fields) => {
      const query = LikedNovelsQuerySchema.safeParse(request.query);
      if (!query.success) return reply.code(400).send(fail('BAD_REQUEST', '列表参数无效'));
      const data = await likedNovels(userId, query.data.cursor);
      fields.item_count = data.items.length;
      return reply.send(ok(data));
    })
  );

  // @frontend-ready: true — permanent single-book unlock with stardust (bonus first); idempotent per user + book
  app.post(
    '/api/novels/:id/unlock',
    options,
    handle('unlock', async (request, reply, userId, fields) => {
      const id = novelId(request, reply, fields);
      if (!id) return;
      const body = UnlockNovelSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send(fail('BAD_REQUEST', '解锁参数无效'));
      const result = await unlockNovel(userId, id, body.data.credits);
      fields.outcome = result.data.outcome;
      fields.charged_credits = result.data.charged_credits;
      fields.main_credits = result.mainCredits;
      fields.bonus_credits = result.bonusCredits;
      return reply.send(ok(result.data));
    })
  );

  // @frontend-ready: true — desired-state like (= favorite), safe to retry
  app.put(
    '/api/novels/:id/like',
    options,
    handle('like', async (request, reply, userId, fields) => {
      const id = novelId(request, reply, fields);
      if (!id) return;
      const body = SetNovelLikeSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send(fail('BAD_REQUEST', '喜欢参数无效'));
      fields.liked = body.data.liked;
      return reply.send(ok(await setNovelLike(userId, id, body.data.liked)));
    })
  );

  // @frontend-ready: true — last-write-wins reading position, throttled by the client
  app.put(
    '/api/novels/:id/progress',
    options,
    handle('progress', async (request, reply, userId, fields) => {
      const id = novelId(request, reply, fields);
      if (!id) return;
      const body = SetNovelProgressSchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send(fail('BAD_REQUEST', '进度参数无效'));
      fields.chapter_no = body.data.chapter_no;
      await saveNovelProgress(userId, id, body.data.chapter_no, body.data.position);
      return reply.send(ok({ saved: true }));
    })
  );
}
