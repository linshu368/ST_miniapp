/**
 * 把有资格的人逐个算好（约一千人）。聊天优先：截止是零点，正是一天里聊得最多的时候，
 * 所以等到凌晨 4 点才开始；一次只算一个，算完歇三倍的时间，全部算完约一小时，离开放还有 15 小时。
 * 算完后每十分钟看一次有没有新达到资格的人。多实例同时跑只是重复计算，写入幂等。
 */
import type { FastifyBaseLogger } from 'fastify';
import type { YearReviewConfig } from '@miniapp/shared';
import { runObservedJob } from '../../platform/observability/jobs.js';
import { buildYearReviewSnapshot, listYearReviewPending } from './repository.js';
import { readYearReviewConfig } from './service.js';

const POLL_INTERVAL_MS = 60_000;
const BATCH_SIZE = 40;
/** 截止之后再等这么久才给所有人算：零点 → 凌晨 4 点 */
const OFF_PEAK_DELAY_MS = 4 * 3_600_000;
/** 没人要算，或这一批全失败了：隔这么久再看，不反复压数据库 */
const IDLE_RECHECK_MS = 10 * 60_000;
const MIN_REST_MS = 1_000;
const LIST_TIMEOUT_MS = 10_000;
const BUILD_TIMEOUT_MS = 90_000;

let timer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;
let idleUntil = 0;

const rest = (took: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, Math.max(MIN_REST_MS, took * 3)).unref());

async function buildBatch(
  config: YearReviewConfig,
  everyone: boolean,
  log: FastifyBaseLogger
): Promise<void> {
  const cutoffAt = config.stats_cutoff_at;
  const pending = await listYearReviewPending(
    { cutoffAt, everyone, previewUserIds: config.preview_user_ids, limit: BATCH_SIZE },
    AbortSignal.timeout(LIST_TIMEOUT_MS)
  );
  if (pending.length === 0) {
    if (everyone) idleUntil = Date.now() + IDLE_RECHECK_MS;
    return;
  }
  const started = Date.now();
  let failed = 0;
  for (const userId of pending) {
    if (!timer) break;
    const userStarted = Date.now();
    try {
      await buildYearReviewSnapshot(userId, cutoffAt, AbortSignal.timeout(BUILD_TIMEOUT_MS));
    } catch (err) {
      failed += 1;
      log.warn({ err, event: 'year_review.build_failed' }, 'year review snapshot failed');
    }
    await rest(Date.now() - userStarted);
  }
  if (failed === pending.length) idleUntil = Date.now() + IDLE_RECHECK_MS;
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
    if (inFlight || Date.now() < idleUntil) return;
    inFlight = true;
    try {
      const config = await readYearReviewConfig();
      if (!config || Date.now() >= Date.parse(config.close_at)) return;
      const everyone = Date.now() >= Date.parse(config.stats_cutoff_at) + OFF_PEAK_DELAY_MS;
      if (everyone || config.preview_user_ids.length > 0) await buildBatch(config, everyone, log);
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
