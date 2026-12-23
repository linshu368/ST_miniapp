/**
 * 从材料到一张图：写画面词并出图，最多画两次（每次都重新写画面词）。
 * 只读上游、不碰数据库和钱，结算在 run.ts。
 */
import { randomInt } from 'node:crypto';
import type { RequestLogger } from '../../lib/logger.js';
import {
  assembleEdit,
  assemblePrompt,
  EditOutputSchema,
  WriterOutputSchema,
  type AssembledPrompt,
} from './assemble.js';
import type { ChatImageRuntime } from './config.js';
import { callDeepSeekJson } from './deepseek.js';
import { ChatImageError } from './errors.js';
import {
  editMessage,
  editSystemPrompt,
  writerMessage,
  writerSystemPrompt,
  type ChatImageScene,
} from './prompts.js';
import { drawImage, type DrawResult } from './venice.js';

/** 这几个数连同次数决定最坏耗时；改大时要同步 CHAT_IMAGE_STALE_SECONDS，否则还在画就会被当成丢了。 */
const TEXT_TIMEOUT_MS = 20_000;
const IMAGE_TIMEOUT_MS = 60_000;
export const MAX_DRAW_ATTEMPTS = 2;

export interface DrawProgress {
  attempts: number;
  /** 最后一次出图用的提示词，画没画出来都存，便于排查 */
  promptSnapshot: Record<string, unknown> | null;
}

export interface DrawnImage {
  image: Extract<DrawResult, { ok: true }>;
  rating: string;
}

type Written =
  | { ok: true; assembled: AssembledPrompt; moment: string; seed: number | null }
  | { ok: false; detail: string };

/**
 * 三种情况：玩家写了一句要求，就在正在看的那张图上改；没写但之前改过，照同样的内容再画一张，
 * 不然前面花钱改的会全部丢掉；其余从这条回复写起。
 */
async function writePrompt(scene: ChatImageScene, runtime: ChatImageRuntime): Promise<Written> {
  const { previous, customText } = scene;
  if (previous && !customText && previous.edits.length > 0)
    return {
      ok: true,
      assembled: assembleEdit(previous, null, runtime.config),
      moment: '',
      seed: null,
    };

  const base = customText && runtime.redrawPrompt ? previous : null;
  const written = await callDeepSeekJson({
    model: runtime.config.text_model,
    temperature: runtime.config.writer_temperature,
    system:
      base && runtime.redrawPrompt
        ? editSystemPrompt(runtime.writerPrompt, runtime.redrawPrompt)
        : writerSystemPrompt(runtime.writerPrompt),
    user: base ? editMessage(scene, base) : writerMessage(scene),
    timeoutMs: TEXT_TIMEOUT_MS,
  });
  if (!written.ok) return written;
  if (base) {
    const edit = EditOutputSchema.safeParse(written.value);
    if (!edit.success) return { ok: false, detail: 'editor_bad_shape' };
    return {
      ok: true,
      assembled: assembleEdit(base, edit.data, runtime.config),
      moment: edit.data.intent,
      seed: base.seed,
    };
  }
  const output = WriterOutputSchema.safeParse(written.value);
  if (!output.success) return { ok: false, detail: 'writer_bad_shape' };
  return {
    ok: true,
    assembled: assemblePrompt(output.data, runtime.config),
    moment: output.data.moment,
    seed: null,
  };
}

async function drawOnce(
  scene: ChatImageScene,
  runtime: ChatImageRuntime,
  progress: DrawProgress
): Promise<{ ok: true; value: DrawnImage } | { ok: false; detail: string }> {
  const written = await writePrompt(scene, runtime);
  if (!written.ok) return written;
  const { assembled } = written;
  // 改画面沿用上一张的种子，构图才接得上；没画出来再试时换一个，免得同样的结果再来一次
  const seed = (progress.attempts === 1 && written.seed) || randomInt(1, 999_999_999);
  progress.promptSnapshot = {
    moment: written.moment.slice(0, 200),
    ...assembled,
    seed,
    model: runtime.config.image.model,
  };
  const image = await drawImage({
    assembled,
    image: runtime.config.image,
    seed,
    timeoutMs: IMAGE_TIMEOUT_MS,
  });
  if (!image.ok) return image;
  return { ok: true, value: { image, rating: assembled.rating } };
}

/** 第一次没成就重新写词再画一次；两次都不行抛 chat_image_not_drawn。 */
export async function drawWithRetry(
  scene: ChatImageScene,
  runtime: ChatImageRuntime,
  progress: DrawProgress,
  log: RequestLogger,
  imageId: string
): Promise<DrawnImage> {
  let detail = 'unknown';
  while (progress.attempts < MAX_DRAW_ATTEMPTS) {
    progress.attempts += 1;
    const startedAt = Date.now();
    const result = await drawOnce(scene, runtime, progress);
    if (result.ok) return result.value;
    detail = result.detail;
    log.biz.warn(
      {
        event: 'chat_image.attempt_failed',
        imageId,
        attempt: progress.attempts,
        errorCode: detail,
        latencyMs: Date.now() - startedAt,
      },
      '这次没画出来'
    );
  }
  throw new ChatImageError('chat_image_not_drawn', detail);
}
