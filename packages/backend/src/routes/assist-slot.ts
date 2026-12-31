import type { FastifyReply } from 'fastify';

/** 写卡和写 MOD 合起来最多同时这么多，一个人一次一句 */
const MAX_ACTIVE = 16;
const active = new Set<string>();

/** 占一个位置再调模型；人走了（关页面、断网）就停掉，不白花钱。 */
export async function withAssistSlot<T>(
  reply: FastifyReply,
  userId: string,
  busy: () => Error,
  run: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  if (active.has(userId) || active.size >= MAX_ACTIVE) throw busy();
  active.add(userId);
  const abort = new AbortController();
  const disconnected = () => abort.abort();
  reply.raw.on('close', disconnected);
  try {
    return await run(abort.signal);
  } finally {
    active.delete(userId);
    reply.raw.off('close', disconnected);
  }
}
