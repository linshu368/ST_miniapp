/**
 * Telegram 私信（Bot sendMessage）可触达状态持久化。
 *
 * 写入入口：
 * 1. /api/growth/miniapp-entry 从签名校验通过的 initData 同步 allows_write_to_pm；
 *    为避免同一会话内旧 initData 覆盖刚通过原生弹窗获得的授权，allows_write_to_pm=false
 *    时仅补空行，不覆盖已有的 true；
 * 2. POST /api/growth/telegram-pm-permission 记录前端第 5 轮 requestWriteAccess() 结果；
 * 3. Bot 召回收到 403 Forbidden 时回写 allows_write_to_pm=false，避免后续重复触达。
 */
import type { TelegramPmPromptStatus } from '@miniapp/shared';
import { prisma } from '../../lib/db.js';

export async function syncTelegramPmPermissionFromInitData(
  tgId: string,
  allowsWriteToPm: boolean
): Promise<void> {
  if (allowsWriteToPm) {
    await prisma.$executeRaw`
      INSERT INTO features.bot_pm_permissions (user_id, allows_write_to_pm, source, updated_at)
      SELECT id, true, 'init_data', now()
      FROM app_core.users
      WHERE tg_id = ${tgId}
      ON CONFLICT (user_id) DO UPDATE
        SET allows_write_to_pm = true,
            source = CASE
              WHEN features.bot_pm_permissions.source = 'write_access_prompt'
                THEN features.bot_pm_permissions.source
              ELSE 'init_data'
            END,
            updated_at = now()
    `;
    return;
  }

  await prisma.$executeRaw`
    INSERT INTO features.bot_pm_permissions (user_id, allows_write_to_pm, source, updated_at)
    SELECT id, false, 'init_data', now()
    FROM app_core.users
    WHERE tg_id = ${tgId}
    ON CONFLICT (user_id) DO NOTHING
  `;
}

export async function recordTelegramPmPromptResult(
  userId: string,
  status: TelegramPmPromptStatus
): Promise<{ allowsWriteToPm: boolean }> {
  const granted = status === 'allowed';
  const rows = await prisma.$queryRaw<Array<{ allows_write_to_pm: boolean }>>`
    INSERT INTO features.bot_pm_permissions (
      user_id,
      allows_write_to_pm,
      source,
      prompt_result,
      prompted_at,
      updated_at
    )
    VALUES (
      ${userId}::uuid,
      ${granted},
      'write_access_prompt',
      ${status},
      now(),
      now()
    )
    ON CONFLICT (user_id) DO UPDATE
      SET allows_write_to_pm = CASE
            WHEN ${granted} THEN true
            ELSE features.bot_pm_permissions.allows_write_to_pm
          END,
          source = CASE
            WHEN ${granted} THEN 'write_access_prompt'
            ELSE features.bot_pm_permissions.source
          END,
          prompt_result = ${status},
          prompted_at = now(),
          updated_at = now()
    RETURNING allows_write_to_pm
  `;
  return { allowsWriteToPm: Boolean(rows[0]?.allows_write_to_pm ?? granted) };
}

export async function markTelegramPmForbidden(userId: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO features.bot_pm_permissions (user_id, allows_write_to_pm, source, updated_at)
    VALUES (${userId}::uuid, false, 'send_403', now())
    ON CONFLICT (user_id) DO UPDATE
      SET allows_write_to_pm = false,
          source = 'send_403',
          updated_at = now()
  `;
}
