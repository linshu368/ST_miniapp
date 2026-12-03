/**
 * backend / routes / usage-time.ts
 *
 * POST /api/telemetry/usage-time — 前台各板块有效使用时长，累加进 ops.usage_time_observations（Grafana 看老用户时间分配）。
 * 与短剧计时不同，它不随 DRAMA_ENABLED 开关注册。
 */
import type { FastifyInstance } from 'fastify';
import {
  fail,
  ok,
  USAGE_TIME_BODY_LIMIT,
  UsageTimeReportSchema,
  type PostUsageTimeData,
} from '@miniapp/shared';
import { isProductSessionUser } from '../features/product-auth/types.js';
import { requireProductAuth } from '../middleware/product-auth.js';
import { requestLogger } from '../lib/logger.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { UsageTimeRepository } from '../infrastructure/repositories/UsageTimeRepository.js';

const WINDOW_MS = 60_000;
/** 前端一分钟一报，另有切后台时的补报；每用户每分钟 10 次足够，超出多半是异常客户端。 */
const PER_USER_PER_WINDOW = 10;
const TOTAL_PER_WINDOW = 3_000;
const MAX_TRACKED_USERS = 5_000;

/** 只保护本进程的写入量，不作为跨副本一致的限流。 */
function createUploadBudget() {
  const users = new Map<string, { startedAt: number; count: number }>();
  let total = { startedAt: performance.now(), count: 0 };
  return (userKey: string): boolean => {
    const now = performance.now();
    if (now - total.startedAt >= WINDOW_MS) total = { startedAt: now, count: 0 };
    if (users.size >= MAX_TRACKED_USERS) {
      for (const [key, value] of users) if (now - value.startedAt >= WINDOW_MS) users.delete(key);
    }
    let user = users.get(userKey);
    if (!user || now - user.startedAt >= WINDOW_MS) user = { startedAt: now, count: 0 };
    if (
      total.count >= TOTAL_PER_WINDOW ||
      user.count >= PER_USER_PER_WINDOW ||
      (!users.has(userKey) && users.size >= MAX_TRACKED_USERS)
    ) {
      return false;
    }
    total.count += 1;
    user.count += 1;
    users.set(userKey, user);
    return true;
  };
}

export default async function usageTimeRoutes(
  app: FastifyInstance,
  options: { repository?: UsageTimeRepository } = {}
) {
  const repository = options.repository ?? new UsageTimeRepository();
  const allowUpload = createUploadBudget();

  // @frontend-ready: true — 前端 DeferredEntryEffects 每分钟与切后台时上报；失败前端静默丢弃。
  app.post(
    '/api/telemetry/usage-time',
    { preHandler: [requireProductAuth], bodyLimit: USAGE_TIME_BODY_LIMIT },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const budgetKey = isProductSessionUser(request.user)
        ? request.user.businessUserId
        : String(request.user.id);
      if (!allowUpload(budgetKey)) {
        reply.header('Retry-After', '60');
        return reply.status(429).send(fail('RATE_LIMITED', 'Usage time upload limit exceeded'));
      }
      const parsed = UsageTimeReportSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send(fail('BAD_REQUEST', 'Invalid usage time report'));
      }
      const items = parsed.data.items;
      try {
        const dbUser = await getOrCreateDbUser(request.user);
        await repository.record(dbUser.id, items);
      } catch (err) {
        requestLogger(request.log, 'usage-time').sys.warn(
          {
            event: 'usage_time.record_failed',
            areaCount: items.length,
            totalSeconds: items.reduce((sum, item) => sum + item.seconds, 0),
            err,
          },
          'usage time record failed'
        );
        return reply.status(503).send(fail('USAGE_TIME_UNAVAILABLE', 'Usage time not recorded'));
      }
      return reply.status(202).send(ok<PostUsageTimeData>({ accepted: true }));
    }
  );
}
