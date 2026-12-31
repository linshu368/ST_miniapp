import type { FastifyInstance } from 'fastify';
import { fail } from '@miniapp/shared';

/** 和 Fastify 默认的一样：statusCode、status 都认 */
const statusOf = (error: unknown): number => {
  const own = error as { statusCode?: unknown; status?: unknown } | null;
  const status = own?.statusCode || own?.status;
  return typeof status === 'number' && status >= 400 ? status : 500;
};

/**
 * 路由没接住的错误都到这里。数据库错误是普通对象（见 lib/db.ts 的 DbFunctionError），直接抛出时
 * Fastify 会把整个对象连同数据库原文发给用户端，所以 5xx 只回一句通用的话，原文进日志。
 */
export function registerErrorFallback(app: FastifyInstance): void {
  app.setErrorHandler((error: unknown, request, reply) => {
    const status = statusOf(error);
    // 请求本身的问题（格式不对、太大、太频繁）照 Fastify 原来的回
    if (status < 500 && error instanceof Error) return reply.send(error);
    request.log.error({ err: error, event: 'http.request.failed' }, 'Unhandled request error');
    return reply
      .status(status < 500 ? 500 : status)
      .send(fail('INTERNAL_ERROR', '服务暂时出错，请稍后再试'));
  });
}
