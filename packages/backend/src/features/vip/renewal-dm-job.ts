/**
 * VIP 临期续费私信后台任务：每 15 分钟一轮，启动 90 秒后开始（错开沉默召回的 60 秒）。
 * 同一进程内不并发；多副本靠 features.vip_renewal_dm_deliveries 主键占坑。
 */
import type { FastifyBaseLogger } from 'fastify';
import { finishBackgroundOperation, runObservedJob } from '../../platform/observability/jobs.js';
import { runVipRenewalDmBatch } from './renewal-dm.js';

const JOB = 'vip_renewal_dm';
const POLL_INTERVAL_MS = 15 * 60 * 1000;
const STARTUP_DELAY_MS = 90 * 1000;

let startupTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;

function runTick(log: FastifyBaseLogger): Promise<void> {
  return runObservedJob(JOB, async () => {
    if (inFlight) {
      finishBackgroundOperation(JOB, { outcome: 'skipped' });
      return;
    }
    inFlight = true;
    try {
      const summary = await runVipRenewalDmBatch(log);
      // 明确报结果，不然每轮都记一条「结果未确认」；个别发送失败算降级，不升级成 error 告警
      finishBackgroundOperation(JOB, {
        outcome: summary.skipped_reason ? 'skipped' : summary.failed > 0 ? 'degraded' : 'succeeded',
        count: summary.sent,
      });
    } catch (err) {
      log.warn({ err, event: 'vip.renewal_dm.batch_failed' }, 'VIP 续费私信本轮失败');
      finishBackgroundOperation(JOB, { outcome: 'degraded', outcome_known: false, err });
    } finally {
      inFlight = false;
    }
  });
}

export function startVipRenewalDmJob(log: FastifyBaseLogger): void {
  if (startupTimer || pollTimer) return;
  startupTimer = setTimeout(() => {
    startupTimer = null;
    void runTick(log);
    pollTimer = setInterval(() => {
      void runTick(log);
    }, POLL_INTERVAL_MS);
    pollTimer.unref?.();
  }, STARTUP_DELAY_MS);
  startupTimer.unref?.();
}

export function stopVipRenewalDmJob(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}
