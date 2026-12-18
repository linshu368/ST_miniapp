/**
 * 读运营手动延长的畅聊（features.free_chat_grants）。
 * 走 (user_id, ends_at desc) 索引；只取还没结束的和最近结束的（判定要「刚结束」不需要，但顺延只看没结束的，
 * 多取一点防止时钟偏差），行数极小。读失败抛出，由调用方决定降级（判定降级放行、延长则整体失败）。
 */
import { Prisma } from '@prisma/client';
import { queryRestShapedRows } from '../../lib/db.js';
import type { ManualFreeChatFact } from './access.js';

const READ_TIMEOUT_MS = 5_000;
const LOOKBACK_MS = 24 * 60 * 60 * 1000;
const MAX_ROWS = 20;

type Row = { granted_at: string; starts_at: string; ends_at: string };

export async function readManualFreeChat(
  userId: string,
  nowMs: number = Date.now()
): Promise<ManualFreeChatFact[]> {
  const cutoffIso = new Date(nowMs - LOOKBACK_MS).toISOString();
  const rows = await queryRestShapedRows<Row>(
    Prisma.sql`
      select granted_at, starts_at, ends_at
      from features.free_chat_grants
      where user_id = ${userId}::uuid
        and ends_at > ${cutoffIso}::timestamptz
      order by ends_at desc
      limit ${MAX_ROWS}
    `,
    AbortSignal.timeout(READ_TIMEOUT_MS)
  ).catch((error: unknown) => {
    throw new Error(`查询运营延长的畅聊失败：${(error as Error).message}`, { cause: error });
  });
  return rows.map((row) => ({
    grantedAt: row.granted_at,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
  }));
}
