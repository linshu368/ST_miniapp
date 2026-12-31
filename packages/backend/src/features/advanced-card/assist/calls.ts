import { randomUUID } from 'node:crypto';
import type { CardAssistCall } from '../../generation/costs/panel-call-ledger.js';
import {
  callStatusModel,
  StatusModelError,
  type StatusModelChannel,
  type StatusModelMessages,
} from '../../generation/tasks/status-bar-model.js';
import { AssistOutputError } from './edits.js';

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

/**
 * 「说一句就改」的模型调用，写卡和写 MOD 共用。首发没写成（超时、没写完、read 认不出）就换兜底从头来一次；
 * 都不行返回 null，原内容不动。
 */
export async function callAssist<T extends { edits: number }>(input: {
  lane: CardAssistCall['lane'];
  mode: AssistReport['mode'];
  messages: StatusModelMessages;
  read: (output: string) => T;
  signal: AbortSignal;
}): Promise<{ result: T | null; report: AssistReport }> {
  const started = Date.now();
  const report: AssistReport = {
    runId: randomUUID(),
    mode: input.mode,
    channel: null,
    model: null,
    edits: 0,
    failures: [],
    cancelled: false,
  };
  const task = { lane: input.lane, runId: report.runId };
  for (const channel of CHANNELS) {
    const left = TOTAL_MS - (Date.now() - started);
    const timeoutMs = channel === 'primary' ? PRIMARY_MS : left;
    try {
      const reply = await callStatusModel(channel, input.messages, {
        task,
        signal: input.signal,
        limits: { ...LIMITS, timeoutMs },
      });
      const result = input.read(reply.content);
      return { result, report: { ...report, channel, model: reply.model, edits: result.edits } };
    } catch (error) {
      if (!(error instanceof StatusModelError) && !(error instanceof AssistOutputError))
        throw error;
      if (input.signal.aborted) return { result: null, report: { ...report, cancelled: true } };
      report.failures.push(
        `${channel}:${error instanceof StatusModelError ? error.code : error.reason}`
      );
    }
  }
  return { result: null, report };
}
