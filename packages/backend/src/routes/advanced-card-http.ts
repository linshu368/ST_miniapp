import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  ADVANCED_ASSIST_BUSY,
  ADVANCED_ASSIST_FAILED,
  ADVANCED_ASSIST_TOO_LONG,
  ADVANCED_COVER_USED,
  ADVANCED_IMAGE_UNAVAILABLE,
  ADVANCED_IMPORT_TOO_LARGE,
  ADVANCED_IMPORT_UNRECOGNIZED,
  CreatorCharacterIdSchema,
  fail,
  ok,
} from '@miniapp/shared';
import { getOrCreateDbUser } from '../lib/user.js';
import { bindBusinessContext } from '../platform/observability/context.js';

const ERRORS: Record<string, { status: number; code: string; message: string }> = {
  [ADVANCED_IMPORT_UNRECOGNIZED]: {
    status: 422,
    code: ADVANCED_IMPORT_UNRECOGNIZED,
    message: '没认出这个文件，请选春水、日历、风月或酒馆导出的角色卡',
  },
  [ADVANCED_IMPORT_TOO_LARGE]: {
    status: 413,
    code: ADVANCED_IMPORT_TOO_LARGE,
    message: '内容超过上限，请精简后再试',
  },
  [ADVANCED_IMAGE_UNAVAILABLE]: {
    status: 422,
    code: ADVANCED_IMAGE_UNAVAILABLE,
    message: '这张图片没能存下来，请换一张',
  },
  [ADVANCED_COVER_USED]: {
    status: 409,
    code: ADVANCED_COVER_USED,
    message: '这张图已经是别的卡的封面，请换一张',
  },
  OWNER_NOT_FOUND: { status: 404, code: 'NOT_FOUND', message: '没有这个用户' },
  FEATURE_UNAVAILABLE: { status: 403, code: 'FORBIDDEN', message: '大世界卡暂未开放' },
  [ADVANCED_ASSIST_BUSY]: {
    status: 429,
    code: ADVANCED_ASSIST_BUSY,
    message: '上一句还在改，请稍等',
  },
  [ADVANCED_ASSIST_TOO_LONG]: {
    status: 413,
    code: ADVANCED_ASSIST_TOO_LONG,
    message: '内容太长了，这里改不了，请直接在表单里改',
  },
  [ADVANCED_ASSIST_FAILED]: {
    status: 502,
    code: ADVANCED_ASSIST_FAILED,
    message: '这次没改成，原内容没动，换个说法再试一次',
  },
  P0404: { status: 404, code: 'NOT_FOUND', message: '角色或图片已不可用' },
  P0409: { status: 409, code: 'CONFLICT', message: '这份角色已更新，请重新加载后再操作' },
  P0429: { status: 429, code: 'RATE_LIMITED', message: '创作有点频繁，请稍后再试' },
  '22023': { status: 400, code: 'BAD_REQUEST', message: '请先补齐角色必填内容' },
};

const errorCode = (err: unknown): string =>
  err instanceof Error && 'code' in err && typeof err.code === 'string' ? err.code : 'UNKNOWN';

export function sendAdvancedCardFailure(
  request: FastifyRequest,
  reply: FastifyReply,
  action: string,
  err: unknown
) {
  if (err instanceof Error && err.name === 'ZodError')
    return reply.code(400).send(fail('BAD_REQUEST', '填写内容有误或超过上限，请检查后重试'));
  const code = errorCode(err);
  if (code === 'MISSING_FIELDS')
    return reply.code(400).send(fail('MISSING_FIELDS', (err as Error).message));
  const known = ERRORS[code];
  if (known) {
    request.log.info(
      {
        event: 'advanced_card.request.rejected',
        action,
        code,
        ...(err instanceof Error && 'fields' in err ? { fields: err.fields } : {}),
      },
      'advanced card request rejected'
    );
    return reply.code(known.status).send(fail(known.code, known.message));
  }
  // 原始报错可能带卡的正文或图片链接，只记错误码
  request.log.error(
    {
      err: Object.assign(new Error('Advanced card operation failed'), { code }),
      event: 'advanced_card.request.failed',
      action,
    },
    'advanced card operation failed'
  );
  return reply.code(503).send(fail('SERVICE_UNAVAILABLE', '暂时没能完成，请稍后重试'));
}

export const advancedCardFailure = (code: string) =>
  Object.assign(new Error('advanced card request rejected'), { code });

export const handleAdvancedCard =
  (
    action: string,
    run: (request: FastifyRequest, ownerId: string, reply: FastifyReply) => Promise<unknown>
  ) =>
  async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'private, no-store');
    try {
      if (!request.user) return reply.code(401).send(fail('UNAUTHORIZED', '请先登录'));
      return reply.send(ok(await run(request, (await getOrCreateDbUser(request.user)).id, reply)));
    } catch (err) {
      return sendAdvancedCardFailure(request, reply, action, err);
    }
  };

export const advancedCardId = (request: FastifyRequest): string => {
  const id = CreatorCharacterIdSchema.parse((request.params as { id: string }).id);
  bindBusinessContext({ character_id: id, creation_id: id });
  return id;
};
