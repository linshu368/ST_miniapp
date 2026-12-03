/**
 * 运营给某个用户延长免费畅聊（运营 CLI free-zone extend）。
 *
 * 顺延：先按畅聊开放判定算出「此刻起畅聊能连续开放到哪」（新人体验、进群畅聊、开通礼、畅聊日、福利期、
 * 之前的手动延长），交给数据库函数取 max(它, now()) + 小时数落库。读任何一项事实失败都整体失败，
 * 不能退化成「从现在算」——那会让延长的时间和已有畅聊重叠、白送一段。
 * 每次调用新增一行，不幂等：运营要「再加一次」就应该再加一次，防误触靠 CLI 的确认步骤。
 */
import type { AdminFreeChatExtendResponse } from '@miniapp/shared';
import { getDomainDb } from '../../lib/supabase.js';
import { findUserCreatedAt } from '../../lib/user.js';
import { MiniappVipRepository } from '../../infrastructure/repositories/MiniappVipRepository.js';
import { readCommunityFreeChat } from '../community/facts.js';
import { freeZoneCoveredUntil } from './access.js';
import { fetchFreeZoneConfig } from './config.js';
import { readManualFreeChat } from './manual-grants.js';
import { resolveTrialHoursOverride } from './trial-hours-experiment.js';

export class FreeChatExtendError extends Error {
  constructor(
    readonly statusCode: 400 | 404,
    message: string
  ) {
    super(message);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TELEGRAM_ID = /^\d{1,20}$/;
const DB_TIMEOUT_MS = 5_000;

let vipRepository: MiniappVipRepository | null = null;
const vip = () => (vipRepository ??= new MiniappVipRepository());

/** user_ref 是用户 UUID 或 Telegram ID */
async function resolveUser(userRef: string): Promise<{ id: string; createdAt: string | null }> {
  const column = UUID.test(userRef) ? 'id' : TELEGRAM_ID.test(userRef) ? 'tg_id' : null;
  if (!column) throw new FreeChatExtendError(400, '用户要填 UUID 或 Telegram ID（纯数字）');
  const { data, error } = await getDomainDb('app_core')
    .from('users')
    .select('id, created_at')
    .eq(column, userRef)
    .abortSignal(AbortSignal.timeout(DB_TIMEOUT_MS))
    .maybeSingle();
  if (error) throw new Error(`查询用户失败：${error.message}`, { cause: error });
  const row = data as { id: string; created_at: string | null } | null;
  if (!row) throw new FreeChatExtendError(404, `找不到用户 ${userRef}`);
  return { id: row.id, createdAt: row.created_at };
}

export async function extendFreeChat(input: {
  userRef: string;
  hours: number;
  reason?: string;
  operator: string;
  dryRun?: boolean;
  now?: () => Date;
}): Promise<AdminFreeChatExtendResponse> {
  const now = (input.now ?? (() => new Date()))();
  const user = await resolveUser(input.userRef);
  const [config, vipValidUntil, lastVipGrantAt, communityFreeChat, manualFreeChat] =
    await Promise.all([
      fetchFreeZoneConfig(),
      vip().readValidUntil(user.id),
      vip().readLatestGrantAt(user.id),
      readCommunityFreeChat(user.id),
      readManualFreeChat(user.id, now.getTime()),
    ]);
  const trialHoursOverride = await resolveTrialHoursOverride(user.id, user.createdAt, {
    nowMs: now.getTime(),
  });
  const coveredUntil = freeZoneCoveredUntil({
    config,
    now,
    facts: {
      createdAt: user.createdAt ?? (await findUserCreatedAt(user.id)),
      vipValidUntil,
      lastVipGrantAt,
      communityFreeChat,
      manualFreeChat,
      trialHoursOverride,
    },
  });
  const startMs = Math.max(now.getTime(), coveredUntil ?? now.getTime());
  const base = {
    user_id: user.id,
    hours: input.hours,
    current_ends_at: coveredUntil === null ? null : new Date(coveredUntil).toISOString(),
  };
  if (input.dryRun) {
    return {
      ...base,
      dry_run: true,
      starts_at: new Date(startMs).toISOString(),
      ends_at: new Date(startMs + input.hours * 3_600_000).toISOString(),
    };
  }
  const { data, error } = await getDomainDb('features').rpc('grant_free_chat_manual', {
    p_user_id: user.id,
    p_hours: input.hours,
    p_extend_from: coveredUntil === null ? null : new Date(coveredUntil).toISOString(),
    p_operator: input.operator,
    p_reason: input.reason ?? null,
  });
  if (error) throw error;
  const row = (data as Array<{ starts_at: string; ends_at: string }> | null)?.[0];
  if (!row) throw new Error('grant_free_chat_manual returned no row');
  return { ...base, dry_run: false, starts_at: row.starts_at, ends_at: row.ends_at };
}
