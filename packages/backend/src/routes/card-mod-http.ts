import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  ADVANCED_ASSIST_BUSY,
  ADVANCED_ASSIST_FAILED,
  ADVANCED_IMAGE_UNAVAILABLE,
  ADVANCED_IMPORT_TOO_LARGE,
  CARD_MOD_ASSIST_REFUSED,
  CARD_MOD_BLOCKED,
  CARD_MOD_REVIEW_UNAVAILABLE,
  CARD_MOD_TOO_LONG,
  CARD_MOD_TOO_MANY,
  fail,
  ok,
} from '@miniapp/shared';
import { z } from 'zod';
import { ConversationRepositoryError } from '../infrastructure/repositories/conversation-errors.js';
import { getOrCreateDbUser } from '../lib/user.js';

const ERRORS: Record<string, { status: number; code: string; message: string }> = {
  P0404: { status: 404, code: 'NOT_FOUND', message: '这个 MOD 已经用不了了' },
  P0002: { status: 404, code: 'NOT_FOUND', message: '这段对话不存在' },
  P0405: { status: 400, code: 'BAD_REQUEST', message: '这张卡用不了，请换一张' },
  P0409: { status: 409, code: 'CONFLICT', message: '这个 MOD 在别处改过，请重新加载' },
  P0413: { status: 409, code: CARD_MOD_TOO_MANY, message: '开得太多了，先停用几个' },
  P0429: { status: 429, code: 'RATE_LIMITED', message: '新建有点频繁，请稍后再试' },
  '22023': { status: 400, code: 'BAD_REQUEST', message: '这个 MOD 不能用在这里' },
  [CARD_MOD_TOO_LONG]: {
    status: 413,
    code: CARD_MOD_TOO_LONG,
    message: '超过 3 万字，删短后才能发布',
  },
  [CARD_MOD_BLOCKED]: {
    status: 422,
    code: CARD_MOD_BLOCKED,
    message: '内容涉及未成年人的色情描写，不能公开',
  },
  [CARD_MOD_REVIEW_UNAVAILABLE]: {
    status: 503,
    code: CARD_MOD_REVIEW_UNAVAILABLE,
    message: '暂时不能公开，稍后再试；可以先存成私有',
  },
  [ADVANCED_ASSIST_BUSY]: {
    status: 429,
    code: ADVANCED_ASSIST_BUSY,
    message: '上一句还在写，请稍等',
  },
  [ADVANCED_ASSIST_FAILED]: {
    status: 502,
    code: ADVANCED_ASSIST_FAILED,
    message: '这次没写成，原内容没动，换个说法再试一次',
  },
  [CARD_MOD_ASSIST_REFUSED]: {
    status: 422,
    code: CARD_MOD_ASSIST_REFUSED,
    message: '这个写不了，换个别的效果吧',
  },
  [ADVANCED_IMPORT_TOO_LARGE]: {
    status: 413,
    code: ADVANCED_IMPORT_TOO_LARGE,
    message: '内容太多了，存不下',
  },
  [ADVANCED_IMAGE_UNAVAILABLE]: {
    status: 422,
    code: ADVANCED_IMAGE_UNAVAILABLE,
    message: '这张图片没能存下来，请换一张',
  },
};

const errorCode = (err: unknown): string => {
  if (err instanceof ConversationRepositoryError) return 'P0002';
  return err instanceof Error && 'code' in err && typeof err.code === 'string'
    ? err.code
    : 'UNKNOWN';
};

function sendCardModFailure(
  request: FastifyRequest,
  reply: FastifyReply,
  action: string,
  err: unknown
) {
  if (err instanceof z.ZodError)
    return reply.code(400).send(fail('BAD_REQUEST', '填写内容有误或超过上限，请检查后重试'));
  const code = errorCode(err);
  if (code === 'MISSING_FIELDS')
    return reply.code(400).send(fail('MISSING_FIELDS', (err as Error).message));
  const known = ERRORS[code];
  if (known) {
    const unavailable = code === CARD_MOD_REVIEW_UNAVAILABLE;
    request.log[unavailable ? 'warn' : 'info'](
      {
        event: 'card_mod.request.rejected',
        action,
        code,
        // 只有安全错误码，不带内容
        ...(unavailable && err instanceof Error && err.cause instanceof Error
          ? { reason: err.cause.message }
          : {}),
      },
      'card mod request rejected'
    );
    return reply.code(known.status).send(fail(known.code, known.message));
  }
  // 原始报错可能带 MOD 的正文，只记错误码
  request.log.error(
    {
      err: Object.assign(new Error('Card mod operation failed'), { code }),
      event: 'card_mod.request.failed',
      action,
    },
    'card mod operation failed'
  );
  return reply.code(503).send(fail('SERVICE_UNAVAILABLE', '暂时没能完成，请稍后重试'));
}

export const handleCardMod =
  (
    action: string,
    run: (request: FastifyRequest, userId: string, reply: FastifyReply) => Promise<unknown>
  ) =>
  async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'private, no-store');
    try {
      if (!request.user) return reply.code(401).send(fail('UNAUTHORIZED', '请先登录'));
      return reply.send(ok(await run(request, (await getOrCreateDbUser(request.user)).id, reply)));
    } catch (err) {
      return sendCardModFailure(request, reply, action, err);
    }
  };

const IdParams = z.object({ id: z.string().uuid() });
export const uuidParam = (request: FastifyRequest): string => IdParams.parse(request.params).id;
