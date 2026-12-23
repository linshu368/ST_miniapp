/**
 * 一次画图的后台流程：凑材料 → 判断 → 画 → 存 → 结算。
 *
 * 受理接口不等它（用户接着聊天），所以这里吞掉所有异常并写回记录，没有别人接得住。
 * 只有图已经存好才扣费；任何一步失败都不扣，占住的免费次数一并退回。
 */
import type { RequestLogger } from '../../lib/logger.js';
import {
  ChatReplyImageRepository,
  type SettleChatImageStatus,
} from '../../infrastructure/repositories/ChatReplyImageRepository.js';
import type { ChatImageRuntime } from './config.js';
import { drawWithRetry, runGate, type DrawProgress } from './draw.js';
import { ChatImageError } from './errors.js';
import { loadChatImageScene } from './scene.js';
import { deleteChatImage, storeChatImage } from './storage.js';

export interface ChatImageJob {
  imageId: string;
  userId: string;
  sessionId: string;
  messageId: string;
  characterId: string;
  turnIndex: number;
  userInput: string;
  reply: string;
  customText: string | null;
  baseImageId: string | null;
  runtime: ChatImageRuntime;
  log: RequestLogger;
}

const PAID_OR_FREE = new Set<SettleChatImageStatus>(['charged', 'free', 'already_settled']);

export async function runChatImage(job: ChatImageJob): Promise<void> {
  const { imageId, userId, log } = job;
  const repo = new ChatReplyImageRepository();
  const startedAt = Date.now();
  const progress: DrawProgress = { attempts: 0, promptSnapshot: null };
  let storedPath: string | null = null;

  try {
    const scene = await loadChatImageScene(job);
    await runGate(scene, job.runtime, log, imageId);
    const drawn = await drawWithRetry(scene, job.runtime, progress, log, imageId);
    storedPath = await storeChatImage({ userId, imageId, ...drawn.image });

    const settlement = {
      imageId,
      userId,
      storagePath: storedPath,
      width: drawn.image.width,
      height: drawn.image.height,
      attempts: progress.attempts,
      promptSnapshot: progress.promptSnapshot ?? {},
    };
    // 结算超时不代表没扣成：同一个 id 再结一次不会重复扣，能问出真实结果
    const status = await repo.settle(settlement).catch((err: unknown) => {
      log.sys.warn({ event: 'chat_image.settle_retry', imageId, err }, '画图结算出错，再确认一次');
      return repo.settle(settlement);
    });
    if (!PAID_OR_FREE.has(status)) {
      await discard(job, storedPath);
      log.biz.info(
        {
          event: 'chat_image.failed',
          imageId,
          errorCode: `settle_${status}`,
          attempts: progress.attempts,
          latencyMs: Date.now() - startedAt,
        },
        '图画好了但没有结算，不扣费'
      );
      return;
    }
    log.biz.info(
      {
        event: 'chat_image.done',
        imageId,
        attempts: progress.attempts,
        rating: drawn.rating,
        chargeStatus: status,
        writerVersion: job.runtime.versions.writer,
        redrawVersion: job.runtime.versions.redraw,
        latencyMs: Date.now() - startedAt,
      },
      '对话图片画好了'
    );
  } catch (err) {
    await closeFailed(job, repo, { err, progress, storedPath, startedAt });
  }
}

async function closeFailed(
  job: ChatImageJob,
  repo: ChatReplyImageRepository,
  state: { err: unknown; progress: DrawProgress; storedPath: string | null; startedAt: number }
): Promise<void> {
  const { err, progress } = state;
  const expected = err instanceof ChatImageError ? err : null;
  const fields = {
    event: 'chat_image.failed',
    imageId: job.imageId,
    errorCode: expected?.detail ?? 'unexpected',
    attempts: progress.attempts,
    latencyMs: Date.now() - state.startedAt,
  };
  // 判为不能画是正常业务结果；其余失败都要能在错误日志里看到
  if (expected?.code === 'chat_image_refused') job.log.biz.info(fields, '这条回复不能画');
  else job.log.sys.error({ ...fields, err }, '对话图片没画出来');

  try {
    const closed = await repo.fail({
      imageId: job.imageId,
      userId: job.userId,
      errorCode: expected?.code ?? 'chat_image_failed',
      attempts: progress.attempts,
      promptSnapshot: progress.promptSnapshot,
    });
    // closed=false：两次结算都报错但其实已经扣成，图要留着
    if (closed && state.storedPath) await discard(job, state.storedPath);
  } catch (markErr) {
    // 收口也失败就留给过期判定：受理下一张或读列表时按没画出来处理
    job.log.sys.error(
      { event: 'chat_image.close_failed', imageId: job.imageId, err: markErr },
      '标记画图失败时再次出错'
    );
  }
}

async function discard(job: ChatImageJob, path: string): Promise<void> {
  try {
    await deleteChatImage(path);
  } catch (err) {
    job.log.sys.warn(
      { event: 'chat_image.cleanup_failed', imageId: job.imageId, err },
      '清理没用上的图片失败'
    );
  }
}
