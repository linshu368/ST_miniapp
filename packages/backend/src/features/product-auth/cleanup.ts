import { getProductAuthConfig } from '../../platform/runtime-config.js';
import { finishBackgroundOperation, runObservedJob } from '../../platform/observability/jobs.js';
import { observation } from '../../platform/observability/runtime.js';
import { withSessionAdvisoryLock } from '../../lib/postgres-advisory-lease.js';
import { authRpc } from './repository.js';

// 多副本互斥锁编号（固定整型，与 bio-link/payment-alerts 等其他任务锁不冲突）。
const PRODUCT_AUTH_CLEANUP_LOCK_KEY = 918_402_017;

async function runCleanupUnderLease(): Promise<{ acquired: boolean; count: number }> {
  if (!process.env.DIRECT_URL?.trim()) {
    const count = await authRpc<number>('prune_product_auth', {});
    return { acquired: true, count: Number(count) };
  }
  const leased = await withSessionAdvisoryLock(PRODUCT_AUTH_CLEANUP_LOCK_KEY, async () => {
    const count = await authRpc<number>('prune_product_auth', {});
    return Number(count);
  });
  return leased.acquired ? { acquired: true, count: leased.value } : { acquired: false, count: 0 };
}

export function startProductAuthCleanup(): () => Promise<void> {
  const config = getProductAuthConfig();
  if (!config.emailEnabled && !config.telegramEnabled) return async () => {};
  let running: Promise<unknown> | undefined;
  const timer = setInterval(() => {
    void runObservedJob('auth.session.cleanup', async () => {
      if (running) {
        finishBackgroundOperation('auth.session.cleanup', { outcome: 'skipped' });
        return;
      }
      const task = runCleanupUnderLease();
      running = task;
      try {
        const result = await task;
        if (!result.acquired) {
          finishBackgroundOperation('auth.session.cleanup', { outcome: 'skipped' });
          return;
        }
        observation.emit('auth.session.cleaned', 'auth.session.cleanup', {
          outcome: 'succeeded',
          count: result.count,
        });
        finishBackgroundOperation('auth.session.cleanup', {
          outcome: 'succeeded',
          count: result.count,
        });
      } catch (err) {
        finishBackgroundOperation('auth.session.cleanup', { outcome: 'failed', err });
      } finally {
        running = undefined;
      }
    });
  }, 60 * 60_000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running?.catch(() => {});
  };
}
