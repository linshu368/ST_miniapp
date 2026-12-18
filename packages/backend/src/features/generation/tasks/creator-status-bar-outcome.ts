/**
 * 建卡页状态栏 AI 的结果归类与计数：和开场白 / 背景共用两个指标（creator-polish-outcome.ts），
 * kind=status_bar，看板分开统计、不合算。
 *
 * 与开场白 / 背景的差别：不是流式，没有首字窗口；首发试一次（primary），失败直接换兜底（fallback）；
 * 多一类失败 invalid（不是合法 JSON，或没通过状态栏校验）。玩家工具箱、运营批量不计。
 */
import {
  countEngineering,
  durationEngineering,
  type ChatTurnOutcome,
} from '../../../lib/engineering-observability.js';
import { boundedLabel } from '../../../lib/engineering-telemetry-exporter.js';
import { POLISH_MODELS } from './creator-polish-prompts.js';

type AttemptOutcome = ChatTurnOutcome | 'invalid';
const ROLES = ['primary', 'fallback'] as const;
/** 第几次调用算哪一路：补写说明自带 role，其余按先后顺序 */
const roleOf = (item: StatusBarAiAttempt, index: number) => item.role ?? ROLES[index] ?? 'fallback';
const KIND = 'status_bar';

export interface StatusBarAiAttempt {
  /** 只有补写说明那一次带；其余按先后顺序算首发、兜底 */
  role?: 'repair';
  platform: string;
  model: string;
  outcome: AttemptOutcome;
  reason: string;
  durationMs: number;
  /** 没过校验时是哪几条：规则编号，或结构问题的「字段:类型」。只进日志，不含模型写的内容 */
  issues?: string[];
  /** 没过的是哪几项：编号|样式|项目名|说明前 40 字（用户 12-18 同意记），只进日志，排障用 */
  issueItems?: string[];
}

/** 定位到的不合格项；字段都是模型写的，类型不保证 */
export interface UnqualifiedItem {
  code: string;
  item?: { style?: unknown; name?: unknown; desc?: unknown };
}

const ISSUE_ITEMS_MAX = 5;
const ISSUE_DESC_CHARS = 40;

/** 去掉换行和分隔符并截短：safe-log 会整条丢掉带换行或超过 200 字符的字符串 */
const logPiece = (value: unknown, max: number) =>
  typeof value === 'string' ? [...value.replace(/[\s|]+/g, ' ').trim()].slice(0, max).join('') : '';

function issueItemLabel({ code, item }: UnqualifiedItem): string {
  if (!item) return code;
  return [
    code,
    logPiece(item.style, 12),
    logPiece(item.name, 12),
    logPiece(item.desc, ISSUE_DESC_CHARS),
  ].join('|');
}
/** 一次请求里先后几次调用的结局，按顺序追加；调用方传空数组进来收 */
export type StatusBarAiTrace = StatusBarAiAttempt[];

/** reason 取自 CreatorStatusBarError.reason，值域固定 */
export function attemptFailure(reason: string): { outcome: AttemptOutcome; reason: string } {
  if (reason === 'timeout') return { outcome: 'timeout', reason: 'attempt_deadline' };
  if (reason === 'transport') return { outcome: 'error', reason: 'network' };
  if (reason === 'length') return { outcome: 'interrupted', reason };
  if (reason === 'content_filter') return { outcome: 'refused', reason };
  if (reason === 'not_json') return { outcome: 'invalid', reason };
  if (/^http_5\d\d$/.test(reason)) return { outcome: 'error', reason: 'http_5xx' };
  return { outcome: 'error', reason };
}

/** 模型给了合法 JSON、但没通过校验：把刚记下的成功改成不合格 */
export function markUnqualified(
  trace: StatusBarAiTrace | undefined,
  reason: 'schema' | 'rules',
  issues: UnqualifiedItem[]
) {
  const last = trace?.at(-1);
  if (!last) return;
  Object.assign(last, {
    outcome: 'invalid',
    reason,
    issues: [...new Set(issues.map((issue) => issue.code))],
    issueItems: [...new Set(issues.map(issueItemLabel))].slice(0, ISSUE_ITEMS_MAX),
  });
}

/** 路由出口调用，任何异常只丢这一条计数。作者中途离开的不计用户结果，已有结局的那几次调用照计 */
export function recordStatusBarOutcome(
  trace: StatusBarAiTrace,
  result: { succeeded: boolean; cancelled: boolean; durationMs: number }
): void {
  try {
    trace.forEach(({ platform, model, outcome, reason }, index) =>
      countEngineering('st_creator_polish_calls', {
        kind: KIND,
        role: roleOf(trace[index]!, index),
        trigger: trace[index - 1]?.outcome ?? 'none',
        platform,
        model: boundedLabel('model', model, 64),
        outcome,
        reason,
      })
    );
    if (result.cancelled && !result.succeeded) return;
    const last = trace.at(-1);
    // 一次都没调：补全说明时本来就没有要补的，不算一次使用；失败则是没配密钥等
    if (!last && result.succeeded) return;
    const failure =
      last && last.outcome !== 'success' ? last : { outcome: 'error', reason: 'setup_failed' };
    countEngineering('st_creator_polish_turns', {
      kind: KIND,
      platform: POLISH_MODELS.primary.provider,
      model: boundedLabel('model', POLISH_MODELS.primary.model, 64),
      outcome: result.succeeded ? 'success' : failure.outcome,
      reason: result.succeeded ? 'none' : failure.reason,
      rescue:
        result.succeeded && last && trace.length > 1 ? roleOf(last, trace.length - 1) : 'none',
    });
    durationEngineering('st_creator_polish_duration', result.durationMs, { kind: KIND });
  } catch {
    // 指标丢一条不影响建卡
  }
}

/** 日志用：每次调用的模型、结局、原因、耗时拍平成顶层字段（safe-log 会丢掉对象数组） */
export function statusBarAttemptLogFields(
  trace: StatusBarAiTrace
): Record<string, string | number | string[]> {
  const fields: Record<string, string | number | string[]> = { attemptCount: trace.length };
  trace.forEach((item, index) => {
    const role = roleOf(item, index);
    fields[`${role}Model`] = item.model;
    fields[`${role}Outcome`] = item.outcome;
    fields[`${role}Reason`] = item.reason;
    fields[`${role}Ms`] = item.durationMs;
    if (item.issues) fields[`${role}Issues`] = item.issues;
    if (item.issueItems) fields[`${role}IssueItems`] = item.issueItems;
  });
  return fields;
}
