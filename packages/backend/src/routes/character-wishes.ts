import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AllocateCharacterWishBountySchema,
  CharacterWishQuerySchema,
  CreateCharacterWishSchema,
  RespondCharacterWishSchema,
  SupportCharacterWishSchema,
  CreatorCharacterIdSchema,
  fail,
  ok,
} from '@miniapp/shared';
import { optionalProductAuth, requireProductAuth } from '../middleware/product-auth.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { ANONYMOUS_VIEWER_ID } from '../lib/viewer.js';
import { CharacterWishRepository } from '../features/character-wishes/repository.js';
import {
  CharacterWishDbError,
  wishRejectionCode,
  wishRejectionMessage,
} from '../features/character-wishes/errors.js';

interface WishFailure {
  status: number;
  code: string;
  message: string;
}

/** 业务拒绝（400/402/403/404/409）返回固定文案；其余返回 null 由调用方按故障处理。 */
function wishFailure(err: unknown): WishFailure | null {
  const code = err && typeof err === 'object' && 'code' in err ? err.code : null;
  if (err instanceof CharacterWishDbError && err.insufficientCredits)
    return { status: 402, code: 'INSUFFICIENT_CREDITS', message: '星尘不够，充值后再发布悬赏' };
  const rejection = wishRejectionCode(err);
  if (rejection) return { status: 409, code: rejection, message: wishRejectionMessage(rejection) };
  // 22P02：分配里不合法的 id 在数据库里转 uuid 失败，和其他填写错误一样处理。
  if ((err instanceof Error && err.name === 'ZodError') || code === '22023' || code === '22P02')
    return { status: 400, code: 'BAD_REQUEST', message: '请检查填写内容后再试' };
  if (code === 'P0404')
    return { status: 404, code: 'NOT_FOUND', message: '这条心愿或角色已不可用' };
  if (code === 'P0409')
    return { status: 409, code: 'CONFLICT', message: '这条心愿已经提交，请刷新后查看' };
  if (code === '42501') return { status: 403, code: 'FORBIDDEN', message: '没有操作权限' };
  return null;
}

/** 日志只带 id 和档位，不带正文。 */
function logContext(request: FastifyRequest) {
  const params = request.params as { id?: unknown } | undefined;
  const body = request.body as { id?: unknown; bounty_credits?: unknown } | undefined;
  const wishId = typeof params?.id === 'string' ? params.id : body?.id;
  return {
    wish_id: typeof wishId === 'string' && wishId.length <= 64 ? wishId : undefined,
    bounty_credits: typeof body?.bounty_credits === 'number' ? body.bounty_credits : undefined,
  };
}

/** 统一登录判定、错误映射与每请求一条日志；游客读接口以匿名观察者身份查询。 */
const handle =
  (
    action: string,
    run: (request: FastifyRequest, userId: string) => Promise<unknown>,
    guest = false
  ) =>
  async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'private, no-store');
    if (!request.user && !guest)
      return reply.code(401).send(fail('UNAUTHORIZED', '请重新打开小程序'));
    const started = performance.now();
    let publicErrorCode: string | undefined;
    try {
      const userId = request.user
        ? (await getOrCreateDbUser(request.user)).id
        : ANONYMOUS_VIEWER_ID;
      return reply.send(ok(await run(request, userId)));
    } catch (err) {
      const failure = wishFailure(err);
      if (failure) {
        publicErrorCode = failure.code;
        return reply.code(failure.status).send(fail(failure.code, failure.message));
      }
      const code = err && typeof err === 'object' && 'code' in err ? err.code : null;
      publicErrorCode = 'SERVICE_UNAVAILABLE';
      // Database errors can include submitted text. Log codes, never the body/error detail.
      request.log.error(
        {
          event: 'character_wish.operation',
          err: Object.assign(new Error('Character wish operation failed'), { code }),
          action,
          ...logContext(request),
        },
        'character wish operation failed'
      );
      return reply.code(503).send(fail('SERVICE_UNAVAILABLE', '暂时没能完成，请稍后再试'));
    } finally {
      request.log.info(
        {
          event: 'character_wish.operation',
          action,
          status: reply.statusCode,
          duration_ms: performance.now() - started,
          public_error_code: publicErrorCode,
          ...logContext(request),
        },
        'character wish operation'
      );
    }
  };

export default async function characterWishRoutes(app: FastifyInstance) {
  const repo = new CharacterWishRepository();
  const options = { preHandler: [requireProductAuth], bodyLimit: 8 * 1024 };
  // 心愿墙和详情游客也能看（Web 游客模式）；"我的"对匿名观察者恒为空，提交/支持仍要登录。
  const readOptions = { preHandler: [optionalProductAuth] };
  const wishId = (request: FastifyRequest) =>
    CreatorCharacterIdSchema.parse((request.params as { id: string }).id);
  // paginated anonymous public feed or authenticated owner's wishes.
  app.get(
    '/api/character-wishes',
    readOptions,
    handle(
      'list',
      (request, userId) => repo.list(userId, CharacterWishQuerySchema.parse(request.query)),
      true
    )
  );
  // withdrawn and missing IDs return the same unavailable response.
  app.get(
    '/api/character-wishes/:id',
    readOptions,
    handle('detail', (request, userId) => repo.get(userId, wishId(request)), true)
  );
  // caller UUID makes submission retries idempotent.
  app.post(
    '/api/character-wishes',
    options,
    handle('create', (request, userId) =>
      repo.create(userId, CreateCharacterWishSchema.parse(request.body))
    )
  );
  // explicit desired state, never an ambiguous toggle.
  app.put(
    '/api/character-wishes/:id/support',
    options,
    handle('support', (request, userId) =>
      repo.setSupported(
        userId,
        wishId(request),
        SupportCharacterWishSchema.parse(request.body).supported
      )
    )
  );
  // only the authenticated author can withdraw; repeated requests are safe.
  app.delete(
    '/api/character-wishes/:id',
    options,
    handle('withdraw', (request, userId) => repo.withdraw(userId, wishId(request)))
  );
  // only an owned, currently public published card may respond.
  app.post(
    '/api/character-wishes/:id/responses',
    options,
    handle('respond', (request, userId) =>
      repo.linkResponse({
        userId,
        wishId: wishId(request),
        characterId: RespondCharacterWishSchema.parse(request.body).character_id,
      })
    )
  );
  // 许愿人分配悬赏：必须恰好分完；request_id 让重试安全。
  app.post(
    '/api/character-wishes/:id/allocation',
    options,
    handle('allocate', (request, userId) =>
      repo.allocate(userId, wishId(request), AllocateCharacterWishBountySchema.parse(request.body))
    )
  );
}
