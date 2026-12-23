/**
 * 从材料到一张图：先判断一次是否涉及未成年，通过后最多画两次（每次都重新写画面词）。
 * 只读上游、不碰数据库和钱，结算在 run.ts。
 */
import { randomInt } from 'node:crypto';
import type { RequestLogger } from '../../lib/logger.js';
import {
  assemblePrompt,
  containsBlockedWord,
  keptTagRatio,
  WriterOutputSchema,
} from './assemble.js';
import type { ChatImageRuntime } from './config.js';
import { callDeepSeekJson } from './deepseek.js';
import { ChatImageError } from './errors.js';
import {
  gateMessage,
  gateSystemPrompt,
  writerMessage,
  writerSystemPrompt,
  type ChatImageScene,
} from './prompts.js';
import { drawImage, type DrawResult } from './venice.js';

/** 这几个数连同次数决定最坏耗时；改大时要同步 CHAT_IMAGE_STALE_SECONDS，否则还在画就会被当成丢了。 */
const TEXT_TIMEOUT_MS = 20_000;
const IMAGE_TIMEOUT_MS = 60_000;
export const MAX_DRAW_ATTEMPTS = 2;
const MAX_GATE_CALLS = 2;

export interface DrawProgress {
  attempts: number;
  /** 最后一次出图用的提示词，画没画出来都存，便于排查 */
  promptSnapshot: Record<string, unknown> | null;
}

export interface DrawnImage {
  image: Extract<DrawResult, { ok: true }>;
  rating: string;
  /** 改写后留下的标签比例；没改写为 null */
  keptTags: number | null;
}

/**
 * 只有明确返回 minor=false 才算通过。超时、报错、格式不对就地再问一次，还是没有结果就不画：
 * 没判断出来不等于没问题。
 */
export async function runGate(
  scene: ChatImageScene,
  runtime: ChatImageRuntime,
  log: RequestLogger,
  imageId: string
): Promise<void> {
  const startedAt = Date.now();
  let detail = 'gate_bad_verdict';
  for (let call = 1; call <= MAX_GATE_CALLS; call += 1) {
    const result = await callDeepSeekJson({
      model: runtime.config.text_model,
      temperature: 0,
      system: gateSystemPrompt(runtime.gatePrompt),
      user: gateMessage(scene),
      timeoutMs: TEXT_TIMEOUT_MS,
    });
    const verdict = result.ok ? (result.value as { minor?: unknown } | null)?.minor : undefined;
    if (typeof verdict === 'boolean') {
      log.biz.info(
        {
          event: 'chat_image.gate',
          imageId,
          outcome: verdict ? 'rejected' : 'succeeded',
          calls: call,
          gateVersion: runtime.versions.gate,
          latencyMs: Date.now() - startedAt,
        },
        verdict ? '画图前判断：不能画' : '画图前判断：通过'
      );
      if (verdict) throw new ChatImageError('chat_image_refused', 'gate_refused');
      return;
    }
    detail = result.ok ? 'gate_bad_verdict' : result.detail;
  }
  throw new ChatImageError('chat_image_gate_failed', detail);
}

async function drawOnce(
  scene: ChatImageScene,
  runtime: ChatImageRuntime,
  progress: DrawProgress
): Promise<{ ok: true; value: DrawnImage } | { ok: false; detail: string }> {
  const written = await callDeepSeekJson({
    model: runtime.config.text_model,
    temperature: runtime.config.writer_temperature,
    system: writerSystemPrompt(runtime.writerPrompt),
    user: writerMessage(scene),
    timeoutMs: TEXT_TIMEOUT_MS,
  });
  if (!written.ok) return written;
  const output = WriterOutputSchema.safeParse(written.value);
  if (!output.success) return { ok: false, detail: 'writer_bad_shape' };

  const assembled = assemblePrompt(output.data, runtime.config);
  const seed = randomInt(1, 999_999_999);
  progress.promptSnapshot = {
    moment: output.data.moment.slice(0, 200),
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
  progress.promptSnapshot.enhanced_prompt = image.enhancedPrompt;
  if (image.enhancedPrompt && containsBlockedWord(image.enhancedPrompt))
    return { ok: false, detail: 'enhanced_prompt_blocked' };
  const keptTags = image.enhancedPrompt
    ? keptTagRatio(assembled.prompt, image.enhancedPrompt)
    : null;
  return { ok: true, value: { image, rating: assembled.rating, keptTags } };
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
