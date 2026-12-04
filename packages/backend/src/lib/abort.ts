/**
 * 等 work，signal 先到就以 signal.reason 拒绝。
 * 用于不支持取消的依赖（如 Prisma 查询）：超时只是调用方不再等，work 本身照常跑完。
 */
export function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
