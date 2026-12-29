/** 状态栏通道的失败原因：没写完时细分到能定位的程度，只进日志和台账，不含正文。 */
export type StatusModelChannel = 'primary' | 'fallback';

/** 没完整结束时的原始信号，只进日志用于核对归类（不含正文）。 */
export interface UnfinishedSignals {
  /** 见到结束标记 [DONE]（非流式回复按已收全处理） */
  completed: boolean;
  finishReason: string | null;
  /** 供应商原始结束原因，如 Gemini 的 SAFETY / PROHIBITED_CONTENT */
  nativeFinishReason?: string | null;
  /** 流里错误块的错误码，如 Surplus 断流时的 stream_incomplete */
  streamError?: string | null;
}

export class StatusModelError extends Error {
  constructor(
    readonly code: string,
    readonly channel: StatusModelChannel,
    readonly signals?: UnfinishedSignals
  ) {
    super(`status_bar_model_${channel}_${code}`);
  }
}

/** 供应商原始结束原因里表示"内容审核拦截"的写法（Gemini / OpenAI 系）。 */
const BLOCKED_NATIVE = /SAFETY|PROHIBITED|BLOCKLIST|SPII|RECITATION|content_filter/i;
/** 流里错误块表示"流断了"的写法（Surplus 断流先发 stream_incomplete 再发 [DONE]）。 */
const INTERRUPTED_STREAM_ERROR = /incomplete|interrupt|disconnect|terminated/i;

/**
 * 没完整结束（不是"收到 [DONE] 且 finish_reason=stop"）时细分原因，按优先级取第一个命中：
 * - truncated：写满 max_tokens 被截断（finish_reason=length）
 * - content_filtered：被内容审核拦截（content_filter，或原始结束原因是 SAFETY 等；finish_reason=error 时靠它区分）
 * - stream_interrupted：流中断（错误块是 stream_incomplete 这类，或既没有结束原因也没有 [DONE]）
 * - stream_error：上游中途报错（finish_reason=error 或其他错误块）
 * - missing_done：finish_reason=stop 但没收到 [DONE]（内容可能其实是完整的）
 * - unfinished_other：其他结束原因
 */
export function unfinishedCode(s: UnfinishedSignals): string {
  if (s.finishReason === 'length') return 'truncated';
  if (s.finishReason === 'content_filter' || BLOCKED_NATIVE.test(s.nativeFinishReason ?? ''))
    return 'content_filtered';
  if (s.streamError && INTERRUPTED_STREAM_ERROR.test(s.streamError)) return 'stream_interrupted';
  if (s.finishReason === 'error' || s.streamError) return 'stream_error';
  if (!s.finishReason && !s.completed) return 'stream_interrupted';
  if (s.finishReason === 'stop' && !s.completed) return 'missing_done';
  return 'unfinished_other';
}
