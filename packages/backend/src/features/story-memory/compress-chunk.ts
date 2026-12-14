import { compressionAttempt, type StoryMemoryCompressionContext } from './compression-attempt.js';
import {
  guardedShrink,
  PROMPT_RATIO,
  mergeBudget,
  needsCondense,
  overCondensed,
  renderCondensePrompt,
  renderMergeBudget,
  renderOverflowRetry,
} from './archive-sections.js';
import { countChars, memoryTargetChars, renderPromptTemplate } from './text.js';
import type { StoryMemoryRejection } from './validate.js';
import {
  StoryMemoryCompressError,
  type StoryMemoryCompressResult,
} from '../generation/tasks/story-memory-compress.js';

export class StoryMemoryJobError extends Error {
  constructor(readonly code: string) {
    super('story_memory_job_' + code);
  }
}

type ChunkResult = Pick<StoryMemoryCompressResult, 'content' | 'inputTokens' | 'outputTokens'>;

/** 第二次并入时附上的原因：超长给出各板块字数和压缩目标；守护板块被删减点名是哪一块 */
function retryNote(input: {
  reason: StoryMemoryRejection;
  output: string;
  sections: string[];
  oldMemory: string | null;
  maxChars: number;
  targetChars: number;
}): string {
  if (input.reason === 'too_long' && input.output) {
    return renderOverflowRetry({
      sections: input.sections,
      output: input.output,
      maxChars: input.maxChars,
      targetChars: input.targetChars,
    });
  }
  const shrunk =
    input.reason === 'guarded_shrink'
      ? guardedShrink(input.oldMemory, input.output, input.sections)
      : null;
  if (shrunk) {
    const title = shrunk.heading.replace(/^##\s*/, '');
    return `【上次校验未通过】「${title}」从 ${shrunk.before} 字删到了 ${shrunk.after} 字，删得太多了。这一块可以简化旧内容，但当前状态、尺度基线和仍然有效的偏好、要求必须保留，不能少于原来的一半。`;
  }
  return `【上次校验未通过】${input.reason}。保留全部分区标题，不输出思考或解释。`;
}

/** 整理结果至少要比旧档案短这么多才用，否则白白多一次改写 */
const CONDENSE_MIN_SAVING = 0.05;

/** 开思考的整理被这些原因打断（思考写满 token、超时）时，补一次关思考的整理 */
const RETRY_WITHOUT_THINKING = new Set(['incomplete', 'timeout', 'first_output_timeout']);

/**
 * 接近上限时先单独整理一次旧档案（11-30 用户定 B）：不带新章节，按 archive-sections 给的板块上限重写。
 * 先开低强度思考整理；思考写满被截断或超时（12-01 统计 228 次里 89 次），再补一次关思考的整理。
 * 整理结果不合格（没变短、亲密 / 偏好 / 要求删过头、某个板块被整块删掉）或调用失败，就用原档案照常并入。
 * 整理结果不单独提交，只作为这次并入的底稿。
 */
async function condenseFirst(input: {
  ctx: StoryMemoryCompressionContext;
  sections: string[];
  oldMemory: string;
  nowTurn: number;
}): Promise<string> {
  const { ctx, sections, oldMemory } = input;
  const oldChars = countChars(oldMemory);
  const { prompt, targetChars } = renderCondensePrompt({
    sections,
    oldMemory,
    nowTurn: input.nowTurn,
  });
  const attemptOnce = (attempt: number, thinking: boolean) =>
    compressionAttempt({
      ctx,
      sections,
      oldMemory,
      stage: 'condense',
      attempt,
      thinking,
      prompt,
      validationMaxChars: Math.floor(oldChars * (1 - CONDENSE_MIN_SAVING)),
      targetChars,
      historyChars: 0,
      recentChars: 0,
      oldMemoryChars: oldChars,
      check: (content) => (overCondensed(oldMemory, content, sections) ? 'over_condensed' : null),
    });
  for (const [attempt, thinking] of [
    [1, true],
    [2, false],
  ] as const) {
    try {
      const { validation } = await attemptOnce(attempt, thinking);
      return validation.ok ? validation.content : oldMemory;
    } catch (err) {
      // 取消要往上抛；超时、上游报错等已由 compressionAttempt 记日志
      if (err instanceof StoryMemoryCompressError && err.code === 'cancelled') throw err;
      const retry =
        thinking && err instanceof StoryMemoryCompressError && RETRY_WITHOUT_THINKING.has(err.code);
      if (!retry) return oldMemory;
    }
  }
  return oldMemory;
}

/**
 * 接近上限先整理（见 condenseFirst），然后一块最多两次并入（11-27 第三版）：
 *   - 每次都在 prompt 末尾附上程序算好的轮次分层和字数上限（见 archive-sections）；
 *   - 第一次不合格（超长、守护板块被删减、缺板块、含思考等）→ 带具体原因再并一次；
 *   - 两次都不合格按最后的原因失败，退避后重试。没超上限的结果直接用，程序不再额外压缩。
 */
export async function compressChunk(input: {
  ctx: StoryMemoryCompressionContext;
  promptVars: Record<string, string>;
  sections: string[];
  oldMemory: string | null;
  /** 本块最后一轮的编号，用来算近期 / 中期 / 早期的分界 */
  nowTurn: number;
}): Promise<ChunkResult> {
  const { ctx, sections } = input;
  const max = ctx.config.memory_max_chars;
  const target = memoryTargetChars(max);
  const oldMemory =
    input.oldMemory && needsCondense(countChars(input.oldMemory), target)
      ? await condenseFirst({ ctx, sections, oldMemory: input.oldMemory, nowTurn: input.nowTurn })
      : input.oldMemory;
  const historyChars = countChars(input.promptVars.new_history ?? '');
  const oldChars = countChars(oldMemory ?? '');
  const budget = mergeBudget({ oldChars, historyChars, targetChars: target });
  const basePrompt =
    renderPromptTemplate(ctx.prompt.template, {
      ...input.promptVars,
      // 用户定：告诉模型的上限打七折（模型总会超），程序校验仍按 memory_max_chars
      max_chars: String(Math.floor(max * PROMPT_RATIO)),
      // 整理过就用整理后的档案做底稿
      old_memory: oldMemory ?? input.promptVars.old_memory ?? '（空）',
    }) +
    '\n\n' +
    renderMergeBudget({
      sections,
      nowTurn: input.nowTurn,
      oldChars,
      budgetChars: budget,
      targetChars: target,
    });
  let note = '';
  let reason: StoryMemoryRejection | null = null;
  for (const attempt of [1, 2]) {
    const { result, validation, output } = await compressionAttempt({
      ctx,
      sections,
      oldMemory,
      stage: 'merge',
      attempt,
      prompt: note ? `${basePrompt}\n\n${note}` : basePrompt,
      validationMaxChars: max,
      targetChars: budget,
      historyChars,
      recentChars: countChars(input.promptVars.recent_context ?? ''),
      oldMemoryChars: oldChars,
    });
    if (validation.ok) return { ...result, content: validation.content };
    reason = validation.reason;
    note = retryNote({ reason, output, sections, oldMemory, maxChars: max, targetChars: target });
  }
  throw new StoryMemoryJobError(reason!);
}
