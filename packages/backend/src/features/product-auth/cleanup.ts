import { getProductAuthConfig } from '../../platform/runtime-config.js';
import { finishBackgroundOperation, runObservedJob } from '../../platform/observability/jobs.js';
import { observation } from '../../platform/observability/runtime.js';
import { authRpc } from './repository.js';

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
      running = authRpc<number>('prune_product_auth', {});
      try {
        const count = await running;
        observation.emit('auth.session.cleaned', 'auth.session.cleanup', {
          outcome: 'succeeded',
          count: Number(count),
        });
        finishBackgroundOperation('auth.session.cleanup', {
          outcome: 'succeeded',
          count: Number(count),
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
