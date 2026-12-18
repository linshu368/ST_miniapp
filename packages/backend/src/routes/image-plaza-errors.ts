import { fail, IMAGE_PLAZA_INVALID_CURSOR } from '@miniapp/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ImagePlazaShareModerationError } from '../features/image-plaza/moderation.js';

export function routeError(request: FastifyRequest, reply: FastifyReply, err: unknown) {
  if (err instanceof ImagePlazaShareModerationError) {
    if (err.code === 'image_plaza_share_rejected') {
      request.log.warn(
        { event: 'image_plaza.share_rejected', reasonCode: err.reasonCode },
        'Image plaza share rejected by moderation'
      );
      return reply
        .status(422)
        .send(fail('SHARE_CONTENT_REJECTED', '该作品暂不符合大厅展示标准，已保留在你的个人记录中'));
    }
    request.log.warn(
      { event: 'image_plaza.share_moderation_unavailable', reasonCode: err.reasonCode },
      'Image plaza share moderation unavailable'
    );
    return reply
      .status(503)
      .send(fail('SHARE_MODERATION_UNAVAILABLE', '审核服务暂时繁忙，请稍后重试'));
  }
  const message = err instanceof Error ? err.message : 'image plaza request failed';
  if (message === IMAGE_PLAZA_INVALID_CURSOR) {
    request.log.warn({ event: 'image_plaza.cursor_rejected' }, 'Image plaza cursor rejected');
    return reply.status(400).send(fail(IMAGE_PLAZA_INVALID_CURSOR, '分页已失效，请刷新广场'));
  }
  const expected =
    /(?:not_found|expired|mismatch|conflict|invalid|insufficient|unavailable|disabled|does_not_support|too_many_active)/.test(
      message
    );
  request.log[expected ? 'warn' : 'error'](
    { err, event: 'image_plaza.request_failed' },
    'Image plaza request failed'
  );
  if (message.includes('insufficient_balance'))
    return reply.status(402).send(fail('INSUFFICIENT_BALANCE', '星尘不足'));
  if (message.includes('too_many_active'))
    return reply.status(429).send(fail('TOO_MANY_ACTIVE_VIDEO_ATTEMPTS', '最多同时生成两个视频'));
  if (message.includes('not_found')) return reply.status(404).send(fail('NOT_FOUND', '内容不存在'));
  if (
    message.includes('disabled') ||
    message.includes('config_invalid') ||
    message.includes('provider_unavailable')
  )
    return reply.status(503).send(fail('IMAGE_PLAZA_UNAVAILABLE', '图片创作暂时用不了'));
  if (expected)
    return reply.status(409).send(fail('REQUEST_REJECTED', '请求状态已变化，请刷新后重试'));
  return reply.status(500).send(fail('INTERNAL_ERROR', '请求失败，请稍后重试'));
}
