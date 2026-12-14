import type { StoryMemoryConfig } from '@miniapp/shared';
import { storyMemoryRoute } from '../generation/providers/surplus-route.js';
import {
  compressStoryMemory,
  StoryMemoryCompressError,
  type StoryMemoryCompressDiagnostics,
} from '../generation/tasks/story-memory-compress.js';
import type { StoryMemoryPromptTemplate } from './config.js';
import { countChars } from './text.js';
import {
  stripCodeFence,
  validateStoryMemory,
  type StoryMemoryRejection,
  type StoryMemoryValidation,
} from './validate.js';

export interface StoryMemoryAttemptDetail extends StoryMemoryCompressDiagnostics {
  /**
   * condense = 接近上限时先单独整理旧档案（不带新章节，11-30 起）；
   * merge = 并入新章节（超长时带各板块目标再并一次，attempt=2）
   */
  stage: 'condense' | 'merge';
  attempt: number;
  job_attempt?: number;
  model: string;
  prompt_version: string;
  hard_max_chars: number;
  validation_max_chars: number;
  target_chars: number;
  prompt_chars: number;
  history_chars: number;
  recent_chars: number;
  old_memory_chars: number;
  duration_ms: number;
  outcome: 'succeeded' | 'rejected' | 'failed' | 'timed_out' | 'cancelled';
  over_limit_chars?: number;
  error_code?: string;
  reason?: StoryMemoryRejection;
  err?: unknown;
  chunk_index?: number;
  chunk_count?: number;
  range_start?: number;
  range_end?: number;
}

export interface StoryMemoryCompressionContext {
  config: StoryMemoryConfig;
  prompt: StoryMemoryPromptTemplate;
  model: string;
  onRejected: (reason: StoryMemoryRejection, detail: StoryMemoryAttemptDetail) => void;
  onAttempt?: (detail: StoryMemoryAttemptDetail) => void;
}

/** Telemetry failure cannot invalidate a usable archive or cause another paid model call. */
export function notifyStoryMemory(callback: (() => void) | undefined): void {
  try {
    callback?.();
  } catch {
    /* The logger owns its output health. */
  }
}

/**
 * 先整理（condense）单独开低强度思考，并入照旧关思考。
 * 11-30 实测（字数打七折 + 大刀阔斧的重写提示词下）：开思考 12 次 7 次压掉 21%～44%、0 次照抄；
 * 关思考 28 次只 11 次成功、15 次几乎原样返回，同一会话照抄会反复出现。用户同意恢复思考。
 * 用户要求「耗时一定要把思考算进去，不要因为思考就判断人家超时」：思考增量算首段输出，首字等 60 秒、
 * 总时长 6 分钟（一块最坏 6+4+4 分钟，在 15 分钟租约内）。输出 64000 token：low 偶尔想到 6.5 万字，
 * 48000 时 12 次里 2 次被思考写满截断。
 */
const CONDENSE_CALL = {
  reasoningEffort: 'low',
  firstOutputTimeoutMs: 60_000,
  timeoutMs: 360_000,
  maxOutputTokens: 64_000,
} as const;

export async function compressionAttempt(input: {
  ctx: StoryMemoryCompressionContext;
  prompt: string;
  sections: string[];
  oldMemory: string | null;
  stage: StoryMemoryAttemptDetail['stage'];
  attempt: number;
  validationMaxChars: number;
  targetChars: number;
  historyChars: number;
  recentChars: number;
  oldMemoryChars: number;
  /** 基本校验通过后的额外检查，返回拒绝原因就按不合格处理 */
  check?: (content: string) => StoryMemoryRejection | null;
  /** 整理默认开低强度思考；思考写满被截断或超时后补的那一次传 false，按配置关思考 */
  thinking?: boolean;
}) {
  const { ctx } = input;
  const startedAt = performance.now();
  const detail = {
    stage: input.stage,
    attempt: input.attempt,
    model: ctx.model,
    prompt_version: ctx.prompt.version,
    hard_max_chars: ctx.config.memory_max_chars,
    validation_max_chars: input.validationMaxChars,
    target_chars: input.targetChars,
    prompt_chars: countChars(input.prompt),
    history_chars: input.historyChars,
    recent_chars: input.recentChars,
    old_memory_chars: input.oldMemoryChars,
  };
  let result: Awaited<ReturnType<typeof compressStoryMemory>>;
  try {
    result = await compressStoryMemory({
      model: ctx.model,
      route: storyMemoryRoute(ctx.config),
      prompt: input.prompt,
      temperature: ctx.config.temperature,
      ...(input.stage === 'condense' && input.thinking !== false
        ? CONDENSE_CALL
        : {
            reasoningEffort: ctx.config.reasoning_effort,
            firstOutputTimeoutMs: ctx.config.first_output_timeout_ms,
          }),
    });
  } catch (err) {
    const code = err instanceof StoryMemoryCompressError ? err.code : 'internal';
    notifyStoryMemory(() =>
      ctx.onAttempt?.({
        ...detail,
        ...(err instanceof StoryMemoryCompressError ? err.diagnostics : {}),
        ...(err instanceof StoryMemoryCompressError && err.diagnostics?.output_chars !== undefined
          ? {
              over_limit_chars: Math.max(
                0,
                err.diagnostics.output_chars - input.validationMaxChars
              ),
            }
          : {}),
        duration_ms: Math.round(performance.now() - startedAt),
        outcome:
          code === 'timeout' || code === 'first_output_timeout'
            ? 'timed_out'
            : code === 'cancelled'
              ? 'cancelled'
              : 'failed',
        error_code: code,
        err,
      })
    );
    throw err;
  }
  let validation: StoryMemoryValidation = validateStoryMemory({
    output: result.content,
    sections: input.sections,
    maxChars: input.validationMaxChars,
    oldMemory: input.oldMemory,
    allowShrink: input.stage === 'condense',
  });
  const extra = validation.ok ? input.check?.(validation.content) : null;
  if (extra) validation = { ok: false, reason: extra };
  const output = stripCodeFence(result.content);
  const outputChars = countChars(output);
  const observation: StoryMemoryAttemptDetail = {
    ...detail,
    ...result.diagnostics,
    ...(result.inputTokens !== null ? { input_tokens: result.inputTokens } : {}),
    ...(result.outputTokens !== null ? { output_tokens: result.outputTokens } : {}),
    output_chars: outputChars,
    over_limit_chars: Math.max(0, outputChars - input.validationMaxChars),
    duration_ms: Math.round(performance.now() - startedAt),
    outcome: validation.ok ? 'succeeded' : 'rejected',
    ...(!validation.ok ? { reason: validation.reason } : {}),
  };
  notifyStoryMemory(() => ctx.onAttempt?.(observation));
  if (!validation.ok) notifyStoryMemory(() => ctx.onRejected(validation.reason, observation));
  return { result, validation, output };
}
