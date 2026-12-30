/**
 * [EXP: 2026-12-10-bot-silence-recall] Bot 沉默召回后台轮询任务：每 15 分钟扫描一次可触达的沉默新用户。
 * 多副本安全由 features.bot_silence_recall_deliveries 主键占坑保证。
 */
import type { FastifyBaseLogger } from 'fastify';
import { runObservedJob } from '../../platform/observability/jobs.js';
import { runBotSilenceRecallBatch } from './bot-silence-recall.js';

const POLL_INTERVAL_MS = 15 * 60 * 1000;
const STARTUP_DELAY_MS = 60 * 1000;

let startupTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;

function runRecallTick(log: FastifyBaseLogger): Promise<void> {
  return runObservedJob('bot_silence_recall', async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      await runBotSilenceRecallBatch(log);
    } catch (err) {
      log.warn(
        { err, event: 'growth.bot_silence_recall.batch_failed' },
        'bot silence recall tick failed'
      );
    } finally {
      inFlight = false;
    }
  });
}

export function startBotSilenceRecallJob(log: FastifyBaseLogger): void {
  if (startupTimer || pollTimer) return;

  startupTimer = setTimeout(() => {
    startupTimer = null;
    void runRecallTick(log);
    pollTimer = setInterval(() => {
      void runRecallTick(log);
    }, POLL_INTERVAL_MS);
    pollTimer.unref?.();
  }, STARTUP_DELAY_MS);
  startupTimer.unref?.();
}

export function stopBotSilenceRecallJob(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}
