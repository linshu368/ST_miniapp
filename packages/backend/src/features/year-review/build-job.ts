/**
 * 截止时刻一过，把有资格的人逐个算好（约一千人，串行，几十分钟内跑完，开放前有 20 小时余量）。
 * 之后每分钟只查一次有没有新达到资格的人。多实例同时跑只是重复计算，写入幂等。
 */
import type { FastifyBaseLogger } from 'fastify';
import type { YearReviewConfig } from '@miniapp/shared';
import { runObservedJob } from '../../platform/observability/jobs.js';
import { buildYearReviewSnapshot, listYearReviewPending } from './repository.js';
import { readYearReviewConfig } from './service.js';

const POLL_INTERVAL_MS = 60_000;
const BATCH_SIZE = 40;
const LIST_TIMEOUT_MS = 10_000;
const BUILD_TIMEOUT_MS = 90_000;

let timer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;

async function buildBatch(config: YearReviewConfig, log: FastifyBaseLogger): Promise<void> {
  const cutoffAt = config.stats_cutoff_at;
  const pending = await listYearReviewPending(
    { cutoffAt, previewUserIds: config.preview_user_ids, limit: BATCH_SIZE },
    AbortSignal.timeout(LIST_TIMEOUT_MS)
  );
  if (pending.length === 0) return;
  const started = Date.now();
  let failed = 0;
  for (const userId of pending) {
    if (!timer) break;
    try {
      await buildYearReviewSnapshot(userId, cutoffAt, AbortSignal.timeout(BUILD_TIMEOUT_MS));
    } catch (err) {
      failed += 1;
      log.warn({ err, event: 'year_review.build_failed' }, 'year review snapshot failed');
    }
  }
  log.info(
    {
      event: 'year_review.build',
      built: pending.length - failed,
      failed,
      duration_ms: Date.now() - started,
    },
    'year review snapshots built'
  );
}

function tick(log: FastifyBaseLogger): Promise<void> {
  return runObservedJob('year_review_build', async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const config = await readYearReviewConfig();
      if (!config || Date.now() >= Date.parse(config.close_at)) return;
      const due = Date.now() >= Date.parse(config.stats_cutoff_at);
      if (due || config.preview_user_ids.length > 0) await buildBatch(config, log);
    } catch (err) {
      log.warn({ err, event: 'year_review.build_tick_failed' }, 'year review build tick failed');
    } finally {
      inFlight = false;
    }
  });
}

export function startYearReviewBuildJob(log: FastifyBaseLogger): void {
  if (timer) return;
  timer = setInterval(() => void tick(log), POLL_INTERVAL_MS);
  timer.unref?.();
}

export function stopYearReviewBuildJob(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
