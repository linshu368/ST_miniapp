import type { FastifyInstance } from 'fastify';
import {
  ConfirmAgeGateRequestSchema,
  fail,
  ok,
  type AgeGateStatus,
  type ConfirmAgeGateData,
} from '@miniapp/shared';
import { requireProductAuth } from '../middleware/product-auth.js';
import { getOrCreateDbUser } from '../lib/user.js';
import {
  USER_MARK_KEYS,
  UserMarksRepository,
} from '../infrastructure/repositories/UserMarksRepository.js';

const AGE_GATE_MARK = USER_MARK_KEYS.ageGateConfirmedV1;
/**
 * 用户 12-08 定：老用户不折腾，只有新用户第一次打开时弹。
 * 以账号注册时间为准，老账号不补确认记录（没确认过就不写"确认过"）。
 */
const AGE_GATE_NEW_USERS_SINCE = Date.parse('2026-12-08T00:00:00+08:00');

type StatusReason = 'existing_user' | 'confirmed' | 'pending';

export function ageGateReason(createdAt: string, confirmed: () => Promise<boolean>) {
  const created = Date.parse(createdAt);
  // 读不出注册时间时按新用户处理：多弹一次，不漏弹。
  if (Number.isFinite(created) && created < AGE_GATE_NEW_USERS_SINCE)
    return Promise.resolve<StatusReason>('existing_user');
  return confirmed().then<StatusReason>((done) => (done ? 'confirmed' : 'pending'));
}

export default async function ageGateRoutes(app: FastifyInstance) {
  const marks = new UserMarksRepository();

  // 前端只在本机没有确认记录时问一次（每台设备最多一次），结果写回本机。
  // @frontend-ready: true
  app.get('/api/users/age-gate', { preHandler: [requireProductAuth] }, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const started = Date.now();
    try {
      const user = await getOrCreateDbUser(request.user);
      const reason = await ageGateReason(
        user.created_at,
        async () => (await marks.readOne(user.id, AGE_GATE_MARK)) !== null
      );
      request.log.info(
        {
          event: 'age_gate.status',
          kind: 'biz',
          reason,
          required: reason === 'pending',
          duration_ms: Date.now() - started,
        },
        'age gate status'
      );
      return reply
        .header('Cache-Control', 'private, no-store')
        .send(ok<AgeGateStatus>({ required: reason === 'pending' }));
    } catch (err) {
      request.log.warn(
        {
          err,
          event: 'age_gate.status_failed',
          kind: 'sys',
          duration_ms: Date.now() - started,
        },
        'age gate status failed'
      );
      return reply.status(503).send(fail('AGE_GATE_UNAVAILABLE', '暂时无法读取'));
    }
  });

  // 点「我已满 18 岁，进入」后记到账号上；网页游客注册/登录后由前端补记。重复记只累加次数。
  // @frontend-ready: true
  app.post('/api/users/age-gate', { preHandler: [requireProductAuth] }, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const body = ConfirmAgeGateRequestSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send(fail('INVALID_REQUEST', '协议版本不正确'));
    const started = Date.now();
    try {
      const user = await getOrCreateDbUser(request.user);
      await marks.touch(user.id, AGE_GATE_MARK);
      request.log.info(
        {
          event: 'age_gate.confirmed',
          kind: 'biz',
          version: body.data.version,
          duration_ms: Date.now() - started,
        },
        'age gate confirmed'
      );
      return reply.send(ok<ConfirmAgeGateData>({ recorded: true }));
    } catch (err) {
      request.log.warn(
        {
          err,
          event: 'age_gate.confirm_failed',
          kind: 'sys',
          version: body.data.version,
          duration_ms: Date.now() - started,
        },
        'age gate confirm failed'
      );
      return reply.status(503).send(fail('AGE_GATE_UNAVAILABLE', '暂时无法记录'));
    }
  });
}
