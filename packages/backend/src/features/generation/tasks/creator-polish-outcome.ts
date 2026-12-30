/**
 * 润色结果归类与计数（看板「创作｜润色成功率与失败原因」）。四类失败沿用对话口径（turn-outcome.ts）：
 * 报错 = 出字前失败；中断 = 出字后没写完，含被截断（reason=length）；拒答 = 词池命中或供应商内容过滤；
 * 超时 = 没按时出字。两个指标：
 *
 * 拒答按 reason 分三种，互斥：refusal_minor = 原话提到未成年（只有背景润色分）；refusal_words = 其余文字拒答，
 * 含没说原因的；content_filter = 供应商拦截、不给原因，不猜是否涉及未成年。
 *
 * 标签 kind 是润色的模块（开场白 / 背景），看板按它分开统计，不合算。
 *
 * - st_creator_polish_turns：每次润色一条，用户最终拿到的结果；platform/model 是首发。
 * - st_creator_polish_calls：首发、兜底、重写每一路各一条，用来看模型自己的成功率；platform/model 是这一路。
 *
 * 不计：用户停止 / 连接断开的（后端分不清这两种，用户侧真实失败率看前端 st_creator_polish_full），
 * 以及起了但没用上的兜底（首发先出字）。与对话不同：用户中途离开前首发已有结局的，首发那一条照记。
 */
import type { CreatorPolishTarget, LlmModelProvider } from '@miniapp/shared';
import { countEngineering, type ChatTurnOutcome } from '../../../lib/engineering-observability.js';
import { boundedLabel } from '../../../lib/engineering-telemetry-exporter.js';
import type { PolishAttemptReport, PolishRaceResult, PolishRole } from './creator-polish-race.js';

export type PolishModels = Record<PolishRole, { provider: LlmModelProvider; model: string }>;

interface Verdict {
  outcome: ChatTurnOutcome;
  reason: string;
}

export interface PolishCallRecord extends Verdict {
  role: 'primary' | 'fallback' | 'rewrite';
  /** 兜底 / 重写为什么启动，即首发的失败类型；首发为 none */
  trigger: 'none' | Exclude<ChatTurnOutcome, 'success'>;
}

export interface PolishTurnRecord extends Verdict {
  rescue: 'none' | 'fallback' | 'rewrite';
}

/** 一路调用的结局；被取消或没用上的返回 null。timedOut：撞上整次润色的总时限，此时读流也显示 cancelled */
function callVerdict(report: PolishAttemptReport, timedOut: boolean): Verdict | null {
  const started = report.firstTokenMs !== null;
  switch (report.end) {
    case null:
      return null;
    case 'race_lost':
      return report.role === 'primary'
        ? { outcome: 'timeout', reason: 'first_token_deadline' }
        : null;
    case 'cancelled':
      if (!timedOut) return null;
      return { outcome: started ? 'interrupted' : 'timeout', reason: 'total_deadline' };
    case 'refused':
      return {
        outcome: 'refused',
        reason: report.refusedMinor ? 'refusal_minor' : 'refusal_words',
      };
    case 'content_filter':
      return { outcome: 'refused', reason: 'content_filter' };
    case 'http_error': {
      const status = report.httpStatus ?? 0;
      return { outcome: 'error', reason: status >= 500 ? 'http_5xx' : `http_${status}` };
    }
    case 'transport_error':
      return { outcome: 'error', reason: 'network' };
    case 'completed':
      return started
        ? { outcome: 'success', reason: 'none' }
        : { outcome: 'error', reason: 'empty' };
    case 'stalled':
      return started
        ? { outcome: 'interrupted', reason: 'stalled' }
        : { outcome: 'timeout', reason: 'first_token_deadline' };
    default:
      // length / output_cap / stream_error / provider_error / disconnected
      return { outcome: started ? 'interrupted' : 'error', reason: report.end };
  }
}

export function classifyPolish(
  result: PolishRaceResult,
  flags: { cancelled: boolean; timedOut: boolean }
): { turn: PolishTurnRecord | null; calls: PolishCallRecord[] } {
  const { attempts, trigger, winner } = result;
  const rewrite = trigger === 'interrupted' ? attempts.at(-1) : undefined;
  const primary = attempts.find((item) => item.role === 'primary');
  const primaryVerdict = primary ? callVerdict(primary, flags.timedOut) : null;
  const calls = attempts.flatMap((report): PolishCallRecord[] => {
    const verdict = callVerdict(report, flags.timedOut);
    if (!verdict) return [];
    const role = report === rewrite ? 'rewrite' : report.role;
    return [
      {
        ...verdict,
        role,
        trigger: role === 'primary' ? 'none' : fallbackTrigger(trigger, primaryVerdict),
      },
    ];
  });
  // 用户结果由最后交付（或最后失败）的那一路决定
  const deciding =
    rewrite ?? (winner ? attempts.find((item) => item.role === winner) : attempts.at(-1));
  const verdict = deciding ? callVerdict(deciding, flags.timedOut) : null;
  const turn =
    !verdict || (flags.cancelled && !result.completed)
      ? null
      : {
          ...verdict,
          rescue:
            !result.completed || winner !== 'fallback'
              ? ('none' as const)
              : rewrite
                ? ('rewrite' as const)
                : ('fallback' as const),
        };
  return { turn, calls };
}

function fallbackTrigger(
  trigger: PolishRaceResult['trigger'],
  primary: Verdict | null
): PolishCallRecord['trigger'] {
  // 首发超时起了兜底之后才拒答 / 报错的，启动原因仍是超时
  if (trigger === 'first_token_timeout' || !primary) return 'timeout';
  return primary.outcome === 'success' ? 'error' : primary.outcome;
}

/** 路由出口调用，任何异常只丢这一条计数。kind 是润色的模块；result 为 null = 竞速之前就失败（读预设、没配 key 等） */
export function recordPolishOutcome(
  kind: CreatorPolishTarget,
  result: PolishRaceResult | null,
  flags: { cancelled: boolean; timedOut: boolean },
  models: PolishModels
): void {
  try {
    const { turn, calls } = result ? classifyPolish(result, flags) : setupFailure(flags.cancelled);
    if (turn)
      countEngineering('st_creator_polish_turns', {
        kind,
        ...modelLabels(models.primary),
        ...turn,
      });
    for (const call of calls)
      countEngineering('st_creator_polish_calls', {
        kind,
        ...modelLabels(call.role === 'primary' ? models.primary : models.fallback),
        ...call,
      });
  } catch {
    // 指标丢一条不影响润色
  }
}

function modelLabels({ provider, model }: PolishModels[PolishRole]) {
  return { platform: provider, model: boundedLabel('model', model, 64) };
}

function setupFailure(cancelled: boolean): ReturnType<typeof classifyPolish> {
  return {
    turn: cancelled ? null : { outcome: 'error', reason: 'setup_failed', rescue: 'none' },
    calls: [],
  };
}
