import type { FastifyBaseLogger } from 'fastify';
import {
  requestImagePlazaShareModeration,
  type ShareModerationReasonCode,
  type ShareModerationVerdict,
} from '../generation/tasks/image-plaza-share-moderation.js';

export class ImagePlazaShareModerationError extends Error {
  constructor(
    readonly code: 'image_plaza_share_rejected' | 'image_plaza_share_moderation_unavailable',
    readonly reasonCode: ShareModerationReasonCode | 'upstream_error'
  ) {
    super(code);
  }
}

/**
 * 分享到大厅前的纯 Prompt 审核：
 * - 审核通过：放行进入大厅并正常发放分享返利。
 * - 审核拒绝：阻断分享与返利（作品保留在用户个人记录中）。
 * - 上游故障/超时：fail-closed，提示稍后重试，防止故障期间刷屏绕过。
 */
export async function moderateImagePlazaShare(input: {
  prompt: string;
  title?: string;
  mediaType: 'image' | 'video';
  log: FastifyBaseLogger;
}): Promise<ShareModerationVerdict> {
  const startedAt = Date.now();
  let verdict: ShareModerationVerdict;
  try {
    verdict = await requestImagePlazaShareModeration({
      prompt: input.prompt,
      title: input.title,
      mediaType: input.mediaType,
    });
  } catch (err) {
    const safeCode =
      err instanceof Error && /^image_plaza_moderation_[a-z0-9_]+$/.test(err.message)
        ? err.message
        : 'image_plaza_moderation_failed';
    input.log.warn(
      {
        err: new Error(safeCode, { cause: err }),
        event: 'image_plaza.share_moderation.failed',
        mediaType: input.mediaType,
        durationMs: Date.now() - startedAt,
      },
      'Image plaza share moderation failed'
    );
    throw new ImagePlazaShareModerationError(
      'image_plaza_share_moderation_unavailable',
      'upstream_error'
    );
  }

  input.log.info(
    {
      event: 'image_plaza.share_moderation.completed',
      mediaType: input.mediaType,
      model: verdict.model,
      approved: verdict.approved,
      reasonCode: verdict.reasonCode,
      durationMs: Date.now() - startedAt,
    },
    'Image plaza share moderation completed'
  );

  if (!verdict.approved) {
    throw new ImagePlazaShareModerationError('image_plaza_share_rejected', verdict.reasonCode);
  }
  return verdict;
}
