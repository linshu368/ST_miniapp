import type { FastifyInstance } from 'fastify';
import {
  RecordTelegramPmPermissionBodySchema,
  fail,
  ok,
  type RecordTelegramPmPermissionData,
} from '@miniapp/shared';
import { verifyTelegramInitData } from '../middleware/auth.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { recordEntry } from '../features/growth/entry.js';
import {
  recordTelegramPmPromptResult,
  syncTelegramPmPermissionFromInitData,
} from '../features/growth/pm-permission.js';

export default async function growthRoutes(app: FastifyInstance) {
  for (const surface of ['mujian', 'mijing'] as const) {
    const path = surface === 'mujian' ? '/api/growth/mujian-entry' : '/api/growth/miniapp-entry';
    // @frontend-ready: true — both clients report entry; no private-message permission is requested.
    app.post(path, async (request, reply) => {
      const raw = request.headers['x-init-data'];
      let user;
      try {
        if (typeof raw !== 'string') throw new Error('Missing Telegram identity');
        user = verifyTelegramInitData(raw, false);
      } catch {
        return reply.status(401).send(fail('UNAUTHORIZED', 'Telegram 身份无效或已过期'));
      }
      const params = new URLSearchParams(raw);
      const launch = params.get('start_param');
      const source = launch && /^[A-Za-z0-9_-]{3,64}$/.test(launch) ? launch : null;
      try {
        const data = await recordEntry(
          String(user.id),
          surface,
          source,
          Number(params.get('auth_date'))
        );
        if (surface === 'mijing') {
          await syncTelegramPmPermissionFromInitData(
            String(user.id),
            user.allows_write_to_pm === true
          ).catch((err) => {
            request.log.warn(
              { err, event: 'growth.pm_permission.init_sync_failed' },
              'syncing telegram pm permission from initData failed'
            );
          });
        }
        request.log.info({ surface, recorded: data.recorded }, 'growth entry persisted');
        return reply.header('Cache-Control', 'private, no-store').send(ok(data));
      } catch {
        // Database errors may contain SQL parameter values. Keep this event free of launch credentials.
        request.log.error(
          { surface, event: 'growth.entry_failed' },
          'growth entry persistence failed'
        );
        return reply.status(503).send(fail('ENTRY_UNAVAILABLE', '进入记录暂不可用，请稍后重试'));
      }
    });
  }

  // @frontend-ready: true — Telegram Mini App reports the native requestWriteAccess() outcome.
  app.post('/api/growth/telegram-pm-permission', async (request, reply) => {
    const started = Date.now();
    const raw = request.headers['x-init-data'];
    let tgUser;
    try {
      if (typeof raw !== 'string') throw new Error('Missing Telegram identity');
      tgUser = verifyTelegramInitData(raw, false);
    } catch {
      return reply.status(401).send(fail('UNAUTHORIZED', 'Telegram 身份无效或已过期'));
    }

    const parsed = RecordTelegramPmPermissionBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send(fail('INVALID_PARAMS', '私信授权状态参数无效'));
    }

    try {
      const dbUser = await getOrCreateDbUser(tgUser);
      const result = await recordTelegramPmPromptResult(dbUser.id, parsed.data.status);
      request.log.info(
        {
          event: 'growth.pm_permission.recorded',
          status: parsed.data.status,
          allows_write_to_pm: result.allowsWriteToPm,
          duration_ms: Date.now() - started,
        },
        'telegram pm permission prompt result persisted'
      );
      return reply.header('Cache-Control', 'private, no-store').send(
        ok<RecordTelegramPmPermissionData>({
          recorded: true,
          allows_write_to_pm: result.allowsWriteToPm,
        })
      );
    } catch (err) {
      request.log.warn(
        { err, event: 'growth.pm_permission.failed', duration_ms: Date.now() - started },
        'telegram pm permission persistence failed'
      );
      return reply.status(503).send(fail('PM_PERMISSION_UNAVAILABLE', '授权状态暂不可用'));
    }
  });
}
