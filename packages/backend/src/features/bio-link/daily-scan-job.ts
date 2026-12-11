/**
 * 简介挂链接每日后台巡检定时器：每 30 分钟扫描一轮今日未查且未满仓的已挂链用户。
 * 当日已全部巡检完成或无候选时直接快速返回，不触发 Telegram 外呼。
 */
import type { FastifyBaseLogger } from 'fastify';
import { runObservedJob } from '../../platform/observability/jobs.js';
import { runBioLinkDailyScan } from './daily-scan.js';

const POLL_INTERVAL_MS = 30 * 60 * 1000;
const STARTUP_DELAY_MS = 90 * 1000;

let startupTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;

function runScanTick(log: FastifyBaseLogger): Promise<void> {
  return runObservedJob('bio_link_daily_scan', async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      await runBioLinkDailyScan(log);
    } catch (err) {
      log.warn(
        { err, event: 'bio_link.daily_scan.tick_failed' },
        'bio link daily scan tick failed'
      );
    } finally {
      inFlight = false;
    }
  });
}

export function startBioLinkDailyScanJob(log: FastifyBaseLogger): void {
  if (startupTimer || pollTimer) return;

  startupTimer = setTimeout(() => {
    startupTimer = null;
    void runScanTick(log);
    pollTimer = setInterval(() => {
      void runScanTick(log);
    }, POLL_INTERVAL_MS);
    pollTimer.unref?.();
  }, STARTUP_DELAY_MS);
  startupTimer.unref?.();
}

export function stopBioLinkDailyScanJob(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}
