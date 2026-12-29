import { randomUUID } from 'node:crypto';
import {
  ADVANCED_ASSIST_LIMITS,
  ADVANCED_CARD_LIMITS,
  type AdvancedCardContent,
  type AssistAdvancedCardRequest,
} from '@miniapp/shared';
import {
  callStatusModel,
  StatusModelError,
  type StatusModelChannel,
} from '../../generation/tasks/status-bar-model.js';
import {
  applyEdits,
  assertUsable,
  AssistOutputError,
  dropNewLinks,
  hexTokens,
  readWhole,
} from './edits.js';
import { assistMessages } from './prompt.js';

/** 首发最多占这么久，剩下的留给兜底；整次要赶在网关掐断长请求（约 100 秒）之前结束 */
const PRIMARY_MS = 50_000;
const TOTAL_MS = 90_000;
/** 写网页比更新状态栏长得多，内容几万字时首字也来得慢 */
const LIMITS = {
  firstTokenMs: 12_000,
  maxOutputTokens: 16_000,
  maxResponseBytes: 600_000,
  maxStreamBytes: 6_000_000,
};
const CHANNELS: StatusModelChannel[] = ['primary', 'fallback'];

export interface AssistReport {
  runId: string;
  mode: 'whole' | 'edit';
  /** 成功的那一路；都没成为 null */
  channel: StatusModelChannel | null;
  model: string | null;
  edits: number;
  /** 每一路没用上的原因，按先后 */
  failures: string[];
  cancelled: boolean;
}

export type AssistResult = { content: string | null; report: AssistReport };

export const assistTooLong = (current: string) =>
  current.length > ADVANCED_ASSIST_LIMITS.currentChars;

function readOutput(request: AssistAdvancedCardRequest, output: string) {
  const { target, current } = request;
  // 作者自己就用十六进制写这组色值的，多半在别处直接引用，换算了反而失效
  const convert = target === 'css' && hexTokens(current) === current;
  const known = [current, request.ask, ...request.earlier].join('\n');
  const rewrite = (added: string) => {
    const text = dropNewLinks(added, known);
    return convert ? hexTokens(text) : text;
  };
  const result = current.trim()
    ? applyEdits(current, output, rewrite)
    : { content: rewrite(readWhole(target, output)), edits: 0 };
  assertUsable(target, current, result.content);
  if (result.content.length > ADVANCED_CARD_LIMITS.textChars)
    throw new AssistOutputError('too_long');
  return result;
}

/** 首发没写成（超时、没写完、对不上原文、写错语法）就换兜底从头来一次；都不行返回 null，原内容不动。 */
export async function runCardAssist(
  card: AdvancedCardContent,
  request: AssistAdvancedCardRequest,
  signal: AbortSignal
): Promise<AssistResult> {
  const started = Date.now();
  const messages = assistMessages(card, request);
  const report: AssistReport = {
    runId: randomUUID(),
    mode: request.current.trim() ? 'edit' : 'whole',
    channel: null,
    model: null,
    edits: 0,
    failures: [],
    cancelled: false,
  };
  const task = {
    lane: request.target === 'guide' ? ('card_guide' as const) : ('card_look' as const),
    runId: report.runId,
  };
  for (const channel of CHANNELS) {
    const left = TOTAL_MS - (Date.now() - started);
    const timeoutMs = channel === 'primary' ? PRIMARY_MS : left;
    try {
      const reply = await callStatusModel(channel, messages, {
        task,
        signal,
        limits: { ...LIMITS, timeoutMs },
      });
      const { content, edits } = readOutput(request, reply.content);
      return { content, report: { ...report, channel, model: reply.model, edits } };
    } catch (error) {
      if (!(error instanceof StatusModelError) && !(error instanceof AssistOutputError))
        throw error;
      if (signal.aborted) return { content: null, report: { ...report, cancelled: true } };
      report.failures.push(
        `${channel}:${error instanceof StatusModelError ? error.code : error.reason}`
      );
    }
  }
  return { content: null, report };
}
