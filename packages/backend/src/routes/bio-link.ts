/**
 * backend / routes / bio-link.ts
 *
 * TG 简介挂链接领奖 v2：
 * - POST /api/bio-link/check：检测状态并按北京日往星尘池进池（不直接入钱包）；
 * - POST /api/bio-link/claim：核验此刻仍挂链后一次性清空星尘池入通用钱包。
 * 只对有 Telegram 身份的账号开放（邮箱账号 403、游客被中间件挡）。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { BioLinkCheckRequestSchema, fail, ok, type BioLinkStatusData } from '@miniapp/shared';
import { requireTelegramIdentity } from '../middleware/product-auth.js';
import { getOrCreateDbUser } from '../lib/user.js';
import {
  BioLinkUnavailableError,
  checkBioLink,
  claimBioLink,
} from '../features/bio-link/service.js';

async function handleCheck(request: FastifyRequest, reply: FastifyReply) {
  if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
  const body = BioLinkCheckRequestSchema.safeParse(request.body ?? {});
  if (!body.success) return reply.status(400).send(fail('INVALID_REQUEST', '参数不正确'));
  const started = Date.now();
  const forced = body.data.force === true;
  let userId: string | null = null;
  try {
    const user = await getOrCreateDbUser(request.user);
    userId = user.id;
    const result = await checkBioLink({
      userId: user.id,
      telegramUserId: String(request.user.id),
      force: forced,
      since: body.data.since ?? null,
    });
    request.log.info(
      {
        event: 'bio_link.check',
        kind: 'biz',
        outcome: 'succeeded',
        userId,
        enabled: result.data.enabled,
        state: result.data.state,
        pending_credits: result.data.pending_credits,
        accrued_credits: result.meta.accruedCredits,
        new_invite_rewards: result.data.new_invite_rewards.count,
        forced,
        cached: result.meta.cached,
        telegram_ms: result.meta.telegramMs,
        telegram_reason: result.meta.telegramReason,
        duration_ms: Date.now() - started,
      },
      'bio link checked'
    );
    return reply
      .header('Cache-Control', 'private, no-store')
      .send(ok<BioLinkStatusData>(result.data));
  } catch (err) {
    const unavailable = err instanceof BioLinkUnavailableError;
    request.log[unavailable ? 'warn' : 'error'](
      {
        err,
        event: 'bio_link.check',
        kind: 'sys',
        outcome: 'failed',
        userId,
        forced,
        error_code: unavailable ? 'BIO_LINK_UNAVAILABLE' : 'INTERNAL',
        duration_ms: Date.now() - started,
      },
      'bio link check failed'
    );
    return reply
      .status(unavailable ? 503 : 500)
      .send(fail(unavailable ? 'BIO_LINK_UNAVAILABLE' : 'INTERNAL', '暂时检测不了，稍后再试'));
  }
}

async function handleClaim(request: FastifyRequest, reply: FastifyReply) {
  if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
  const started = Date.now();
  let userId: string | null = null;
  try {
    const user = await getOrCreateDbUser(request.user);
    userId = user.id;
    const result = await claimBioLink({
      userId: user.id,
      telegramUserId: String(request.user.id),
    });
    request.log.info(
      {
        event: 'bio_link.claim',
        kind: 'biz',
        outcome: 'succeeded',
        userId,
        enabled: result.data.enabled,
        state: result.data.state,
        claimed_credits: result.data.claimed_credits,
        pending_credits: result.data.pending_credits,
        cached: result.meta.cached,
        telegram_ms: result.meta.telegramMs,
        telegram_reason: result.meta.telegramReason,
        duration_ms: Date.now() - started,
      },
      'bio link claimed'
    );
    return reply
      .header('Cache-Control', 'private, no-store')
      .send(ok<BioLinkStatusData>(result.data));
  } catch (err) {
    const unavailable = err instanceof BioLinkUnavailableError;
    request.log[unavailable ? 'warn' : 'error'](
      {
        err,
        event: 'bio_link.claim',
        kind: 'sys',
        outcome: 'failed',
        userId,
        error_code: unavailable ? 'BIO_LINK_UNAVAILABLE' : 'INTERNAL',
        duration_ms: Date.now() - started,
      },
      'bio link claim failed'
    );
    return reply
      .status(unavailable ? 503 : 500)
      .send(fail(unavailable ? 'BIO_LINK_UNAVAILABLE' : 'INTERNAL', '暂时领取不了，稍后再试'));
  }
}

export default async function bioLinkRoutes(app: FastifyInstance) {
  // @frontend-ready: true
  app.post('/api/bio-link/check', { preHandler: [requireTelegramIdentity] }, handleCheck);

  // @frontend-ready: true
  app.post('/api/bio-link/claim', { preHandler: [requireTelegramIdentity] }, handleClaim);
}
