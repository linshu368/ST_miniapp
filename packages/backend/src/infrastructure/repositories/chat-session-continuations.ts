// 续章接手出来的会话在会话仓储里的特殊处理：种子会话不可见、可见会话不显示「分支」、续章上新开对话 = 重新接手。
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { callDbFunction, queryRestShapedRows, toDbFunctionError } from '../../lib/db.js';
import { forkContinuation } from '../../features/continuations/repository.js';
import { ContinuationError } from '../../features/continuations/errors.js';
import { ConversationRepositoryError } from './conversation-errors.js';
import type { ChatSessionRow } from './ChatSessionRepository.js';

/**
 * 续章的种子会话（接手者看不到的那段，见 experience.continuation_seed_sessions）一律当作不存在：
 * 种子里有隐藏轮次的原文，打开它就绕过了「只看公开几轮」。
 */
export const NOT_SEED = Prisma.sql`not exists (select 1 from experience.continuation_seed_sessions seed
  where seed.session_id = chat_sessions.id)`;
/** 从种子开出来的可见会话：对用户就是一段新对话，不显示「从第 N 轮分出」，也不暴露种子 id。 */
export const CONTINUATION_FORK = Prisma.sql`exists (select 1 from experience.continuation_seed_sessions seed
  where seed.session_id = chat_sessions.branch_source_session_id) as continuation_fork`;

/** 续章上的「新对话」：开一段新的接手（新请求号），错误翻成会话接口已有的错误码。 */
export async function forkContinuationCard(
  userId: string,
  characterId: string
): Promise<ChatSessionRow> {
  try {
    return await forkContinuation(userId, characterId, randomUUID());
  } catch (error) {
    if (!(error instanceof ContinuationError)) throw error;
    if (error.code === 'CONTINUATION_FORK_RATE_LIMITED')
      throw new ConversationRepositoryError('branch_rate_limited', error.message, { cause: error });
    throw new ConversationRepositoryError('character_not_found', error.message, { cause: error });
  }
}

/**
 * 没经过CONTINUATION_FORK 的会话行（REST 更新、分组列表函数）补上 continuation_fork：
 * 只有分支会话才需要查，一页一次。
 */
export async function markContinuationForks(rows: ChatSessionRow[]): Promise<ChatSessionRow[]> {
  const sources = [
    ...new Set(
      rows.flatMap((row) => (row.branch_source_session_id ? [row.branch_source_session_id] : []))
    ),
  ];
  if (sources.length === 0) return rows;
  let seeds: Set<string>;
  try {
    const found = await queryRestShapedRows<{ session_id: string }>(
      Prisma.sql`select session_id from experience.continuation_seed_sessions
        where session_id = any(${sources}::uuid[])`,
      AbortSignal.timeout(5_000)
    );
    seeds = new Set(found.map((row) => row.session_id));
  } catch (cause) {
    throw new Error(`查询续章会话失败：${toDbFunctionError(cause).message}`, { cause });
  }
  return rows.map((row) =>
    row.branch_source_session_id && seeds.has(row.branch_source_session_id)
      ? { ...row, continuation_fork: true }
      : row
  );
}

/**
 * 续章开头隐藏的轮次（接手者看不到）不能改写、删除或从这里开分支：
 * 删除会把原文回给客户端，开分支会让隐藏轮变成新会话的可见内容。正常界面拿不到这些消息 id，这里是兜底。
 */
export async function assertMessageNotHidden(messageId: string): Promise<void> {
  const { data, error } = await callDbFunction<boolean>(
    Prisma.sql`experience.is_hidden_continuation_message(p_message_id => ${messageId}::uuid)`,
    AbortSignal.timeout(5_000)
  );
  if (error) throw new Error(`判断隐藏轮失败：${error.message}`, { cause: error.cause });
  if (data === true)
    throw new ConversationRepositoryError('turn_hidden', '这一轮接手者看不到，不能操作');
}
