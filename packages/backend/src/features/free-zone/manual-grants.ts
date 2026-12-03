/**
 * 读运营手动延长的畅聊（features.free_chat_grants）。
 * 走 (user_id, ends_at desc) 索引；只取还没结束的和最近结束的（判定要「刚结束」不需要，但顺延只看没结束的，
 * 多取一点防止时钟偏差），行数极小。读失败抛出，由调用方决定降级（判定降级放行、延长则整体失败）。
 */
import { getDomainDb } from '../../lib/supabase.js';
import type { ManualFreeChatFact } from './access.js';

const READ_TIMEOUT_MS = 5_000;
const LOOKBACK_MS = 24 * 60 * 60 * 1000;
const MAX_ROWS = 20;

type Row = { granted_at: string; starts_at: string; ends_at: string };

export async function readManualFreeChat(
  userId: string,
  nowMs: number = Date.now()
): Promise<ManualFreeChatFact[]> {
  const { data, error } = await getDomainDb('features')
    .from('free_chat_grants')
    .select('granted_at, starts_at, ends_at')
    .eq('user_id', userId)
    .gt('ends_at', new Date(nowMs - LOOKBACK_MS).toISOString())
    .order('ends_at', { ascending: false })
    .limit(MAX_ROWS)
    .abortSignal(AbortSignal.timeout(READ_TIMEOUT_MS));
  if (error) throw new Error(`查询运营延长的畅聊失败：${error.message}`, { cause: error });
  return ((data ?? []) as Row[]).map((row) => ({
    grantedAt: row.granted_at,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
  }));
}
