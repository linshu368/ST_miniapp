import type { FastifyInstance } from 'fastify';
import {
  fail,
  ok,
  StarterChipsRequestSchema,
  type StarterChipsResponse,
  type UserOnboardingData,
} from '@miniapp/shared';
import { createFixedWindowLimiter, rateLimitUserKey } from '../lib/rate-limit.js';
import { requireProductAuth } from '../middleware/product-auth.js';

const starterChipsLimiter = createFixedWindowLimiter({
  name: 'starter_chips',
  maxRequests: 60,
  windowMs: 60_000,
});
import { getOrCreateDbUserRecord } from '../lib/user.js';
import { isProductSessionUser } from '../features/product-auth/types.js';
import { generateStarterChips, STARTER_CHIP_TURNS } from '../features/growth/starter-chips.js';
import { resolveDirectRoom } from '../features/growth/direct-room-experiment.js';

const DAY_MS = 24 * 60 * 60_000;

export function onboardingEligibility(
  createdAt: string,
  rounds: number,
  now = Date.now()
): UserOnboardingData {
  const created = Date.parse(createdAt);
  const age = now - created;
  // An empty browser cache is not evidence of a new account. Use server-owned history.
  const eligible = Number.isFinite(age) && age >= 0 && age < DAY_MS && rounds >= 0 && rounds < 10;
  return { eligible, expires_at: eligible ? new Date(created + 7 * DAY_MS).toISOString() : null };
}

export function registerUserOnboardingRoute(app: FastifyInstance): void {
  app.get('/api/users/onboarding', { preHandler: [requireProductAuth] }, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const started = Date.now();
    try {
      const user = await getOrCreateDbUserRecord(request.user);
      const base = onboardingEligibility(user.created_at, Number(user.total_round));
      // [EXP: 2026-12-29-direct-room] 仅 Telegram MiniApp 原生新用户（非 Web/Android 会话、0 轮）入组
      const directRoom =
        base.eligible && user.id && !isProductSessionUser(request.user)
          ? await resolveDirectRoom(user.id, Number(user.total_round))
          : null;
      const data: UserOnboardingData =
        base.eligible && user.id
          ? {
              ...base,
              first_chat_mode: 'icebreaker',
              max_starter_turns: STARTER_CHIP_TURNS,
              ...(directRoom ? { direct_room: directRoom } : {}),
            }
          : base;
      request.log.debug(
        {
          eligible: data.eligible,
          mode: data.first_chat_mode ?? null,
          duration_ms: Date.now() - started,
        },
        'onboarding eligibility'
      );
      return reply.header('Cache-Control', 'private, no-store').send(ok(data));
    } catch (err) {
      request.log.warn(
        { err, duration_ms: Date.now() - started },
        'onboarding eligibility unavailable'
      );
      return reply.status(503).send(fail('ONBOARDING_UNAVAILABLE', '暂时无法读取引导状态'));
    }
  });

  app.post(
    '/api/v1/users/onboarding/starter-chips',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      if (!starterChipsLimiter(request, reply, rateLimitUserKey(request.user))) return;
      const parsed = StarterChipsRequestSchema.safeParse(request.body);
      if (!parsed.success) return reply.status(400).send(fail('INVALID_REQUEST', '参数无效'));
      const chips = await generateStarterChips({
        characterId: parsed.data.character_id,
        messageId: parsed.data.message_id,
        turnIndex: parsed.data.turn_index,
        characterName: parsed.data.character_name,
        assistantText: parsed.data.assistant_text,
      });
      return reply
        .header('Cache-Control', 'private, no-store')
        .send(ok<StarterChipsResponse>({ chips }));
    }
  );
}
