/**
 * 角色卡润色每一路模型调用的台账（表 ops.llm_calls，lane = polish_opening / polish_background，
 * 见 20261218_creator_polish_llm_calls.sql）。
 *
 * 首发、兜底、出字后重写，成功、失败、落败被取消的都记：成本看的是「花了多少」。润色不属于聊天轮次
 * （chat_history_id 为空），同一次润色的各路用 task_run_id 串起来，视图 analytics.creator_polish_run_costs 按它聚成一行。
 * 成本由 call-costs 任务事后补：OpenRouter 按 generation id 查；没拿到 id 的被取消调用按同一次润色其他调用的输入 token 粗估。
 * 写入只为核算花费：不等待、失败只记一笔观测事件，绝不影响润色。
 */
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { CreatorPolishTarget } from '@miniapp/shared';
import { prisma } from '../../../lib/db.js';
import { currentClientSurface } from '../../../platform/observability/context.js';
import { observation } from '../../../platform/observability/runtime.js';
import type { PolishModels } from '../tasks/creator-polish-outcome.js';
import {
  polishAttemptSlots,
  type PolishAttemptReport,
  type PolishAttemptSlot,
  type PolishRaceResult,
} from '../tasks/creator-polish-race.js';

const WRITE_TIMEOUT_MS = 5_000;

interface PolishCallRow {
  provider: string;
  model: string;
  generationId: string | null;
  httpStatus: number | null;
  role: PolishAttemptSlot;
  dispatchedAt: Date;
  endReason: string;
}

const bounded = (value: string | null, max: number) =>
  value && value.length <= max ? value : null;
const status = (value: number | null) =>
  value !== null && Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;

/**
 * 竞速结局 → 台账 end_reason。成本补查只对 cancelled / first_token_deadline 做粗估（call-cost-rules.ts），
 * 所以没出字就被掐掉的两种情况要映射成这两个值：首发落败 = 没按时出字，兜底落败 = 首发先出字后被取消。
 */
export function polishCallEndReason(slot: PolishAttemptSlot, report: PolishAttemptReport): string {
  if (report.end === 'race_lost') return slot === 'primary' ? 'first_token_deadline' : 'cancelled';
  if (report.end === 'stalled' && report.firstTokenMs === null) return 'first_token_deadline';
  return report.end ?? 'unknown';
}

export function polishCallRows(result: PolishRaceResult, models: PolishModels): PolishCallRow[] {
  return polishAttemptSlots(result).map(([slot, report]) => ({
    provider: models[report.role].provider,
    model: report.model,
    generationId: report.generationId,
    httpStatus: report.httpStatus,
    role: slot,
    dispatchedAt: new Date(report.dispatchedAt),
    endReason: polishCallEndReason(slot, report),
  }));
}

async function insertPolishCalls(
  rows: PolishCallRow[],
  lane: string,
  runId: string,
  clientSurface: string | null
): Promise<void> {
  const values = rows.map(
    (row) => Prisma.sql`(
      ${randomUUID()}::uuid, NULL, ${row.provider}, ${bounded(row.model, 256)},
      ${bounded(row.generationId, 512)}, ${status(row.httpStatus)}::integer, ${lane}, ${row.role},
      ${runId}::uuid, ${row.dispatchedAt}::timestamptz, ${row.endReason.slice(0, 32)}, ${clientSurface})`
  );
  await prisma.$executeRaw`
    INSERT INTO ops.llm_calls (
      id, chat_history_id, provider, model, generation_id, http_status, lane, role,
      task_run_id, dispatched_at, end_reason, client_surface)
    VALUES ${Prisma.join(values)}`;
}

/** 润色结束时调：不等待、不抛错。一次润色的各路一条语句写入。 */
export function recordPolishCalls(input: {
  target: CreatorPolishTarget;
  runId: string;
  result: PolishRaceResult;
  models: PolishModels;
}): void {
  const rows = polishCallRows(input.result, input.models);
  if (!rows.length) return;
  const lane = input.target === 'background' ? 'polish_background' : 'polish_opening';
  const started = Date.now();
  void Promise.race([
    insertPolishCalls(rows, lane, input.runId, currentClientSurface()),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('polish_llm_call_write_timeout')), WRITE_TIMEOUT_MS).unref()
    ),
  ]).catch((err: unknown) =>
    observation.emit(
      'polish_llm_call.record_failed',
      'polish_llm_call.record',
      {
        outcome: 'failed',
        outcome_known: true,
        provider: rows[0]!.provider,
        stage: lane,
        error_code: err instanceof Prisma.PrismaClientKnownRequestError ? err.code : 'write_failed',
        duration_ms: Date.now() - started,
      },
      'warn'
    )
  );
}
