/**
 * 简介挂链接每日后台巡检（2026-12-11）：
 * - 只扫已挂过链接（status='linked'）、今天还没查过、今天未产/未领、且星尘池未满的用户；
 * - 满仓（pending >= cap_credits）自动跳过，不浪费 Telegram getChat 配额；
 * - 多副本靠 PostgreSQL session advisory lock（DIRECT_URL）串行；
 * - 单用户异常隔离；遇到 Telegram 429 立即中止本轮，下轮再续。
 */
import type { FastifyBaseLogger } from 'fastify';
import { resolveBioLinkCapDays } from '@miniapp/shared';
import {
  withSessionAdvisoryLock,
  type AdvisoryLeaseResult,
} from '../../lib/postgres-advisory-lease.js';
import { resolveMiniappShortName, resolveTelegramBotUsername } from '../../lib/telegram-links.js';
import { readBioLinkConfig } from './config.js';
import { bioHasOwnLink } from './match.js';
import {
  accrueDailyReward,
  ensureOwnInviteCode,
  listScanCandidates,
  upsertBioLinkState,
} from './repository.js';
import { beijingDate } from './service.js';
import { readTelegramBio } from './telegram-bio.js';

/** 全局唯一 session advisory lock key（避开 731006 / 731007 / 740074）。 */
export const BIO_LINK_DAILY_SCAN_LOCK_KEY = 741_211;
const DEFAULT_BATCH_LIMIT = 100;
const DEFAULT_PACE_MS = 100;

export interface BioLinkDailyScanSummary {
  skippedReason: 'disabled' | 'no_bot_username' | 'lock_busy' | null;
  scanned: number;
  accrued: number;
  capped: number;
  removed: number;
  unreadable: number;
  unknown: number;
  failed: number;
  stoppedOnRateLimit: boolean;
  durationMs: number;
}

export interface BioLinkDailyScanOptions {
  nowMs?: number;
  batchLimit?: number;
  paceMs?: number;
  acquireLease?: <T>(work: () => Promise<T>) => Promise<AdvisoryLeaseResult<T>>;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function emptySummary(
  startedAt: number,
  skippedReason: BioLinkDailyScanSummary['skippedReason']
): BioLinkDailyScanSummary {
  return {
    skippedReason,
    scanned: 0,
    accrued: 0,
    capped: 0,
    removed: 0,
    unreadable: 0,
    unknown: 0,
    failed: 0,
    stoppedOnRateLimit: false,
    durationMs: Date.now() - startedAt,
  };
}

export async function runBioLinkDailyScan(
  log: FastifyBaseLogger,
  options: BioLinkDailyScanOptions = {}
): Promise<BioLinkDailyScanSummary> {
  const startedAt = Date.now();
  const nowMs = options.nowMs ?? startedAt;
  const config = await readBioLinkConfig();
  if (!config) return emptySummary(startedAt, 'disabled');

  const botUsername = await resolveTelegramBotUsername();
  if (!botUsername) return emptySummary(startedAt, 'no_bot_username');

  const acquireLease =
    options.acquireLease ??
    (<T>(work: () => Promise<T>) => withSessionAdvisoryLock(BIO_LINK_DAILY_SCAN_LOCK_KEY, work));

  const lease = await acquireLease(async () => {
    const today = beijingDate(nowMs);
    const nowIso = new Date(nowMs).toISOString();
    const capCredits = config.daily_credits * resolveBioLinkCapDays(config);
    const shortName = resolveMiniappShortName();
    const batchLimit = options.batchLimit ?? DEFAULT_BATCH_LIMIT;
    const paceMs = options.paceMs ?? DEFAULT_PACE_MS;

    const candidates = await listScanCandidates(today, capCredits, batchLimit);
    const summary = emptySummary(startedAt, null);

    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index];
      if (!candidate) continue;
      if (index > 0 && paceMs > 0) await sleep(paceMs);
      summary.scanned += 1;
      try {
        const [code, read] = await Promise.all([
          ensureOwnInviteCode(candidate.userId),
          readTelegramBio(candidate.tgId),
        ]);
        if (read.kind === 'unknown') {
          summary.unknown += 1;
          if (read.reason === 'http_429') {
            summary.stoppedOnRateLimit = true;
            break;
          }
          continue;
        }
        if (read.kind === 'unreadable') {
          await upsertBioLinkState(candidate.userId, 'unreadable', today, nowIso);
          summary.unreadable += 1;
          continue;
        }
        const linked = bioHasOwnLink(read.bio, { botUsername, shortName, code });
        if (!linked) {
          // 删链冻结：池中已攒余额保留不清空，只把状态标记为 removed，等用户挂回后再领。
          await upsertBioLinkState(candidate.userId, 'removed', today, nowIso);
          summary.removed += 1;
          continue;
        }
        const accrual = await accrueDailyReward(
          candidate.userId,
          today,
          config.daily_credits,
          capCredits
        );
        await upsertBioLinkState(candidate.userId, 'linked', today, nowIso);
        if (accrual.status === 'accrued') summary.accrued += 1;
        else if (accrual.status === 'capped') summary.capped += 1;
      } catch (err) {
        summary.failed += 1;
        log.warn(
          { err, event: 'bio_link.daily_scan.user_failed', userId: candidate.userId },
          'bio link daily scan failed for user'
        );
      }
    }

    summary.durationMs = Date.now() - startedAt;
    return summary;
  });

  if (!lease.acquired) {
    const skipped = emptySummary(startedAt, 'lock_busy');
    log.info(
      {
        event: 'bio_link.daily_scan.summary',
        kind: 'sys',
        outcome: 'skipped',
        skipped_reason: 'lock_busy',
        duration_ms: skipped.durationMs,
      },
      'bio link daily scan skipped (lock busy)'
    );
    return skipped;
  }

  const summary = lease.value;
  if (summary.scanned > 0 || summary.failed > 0 || summary.stoppedOnRateLimit) {
    const degraded = summary.failed > 0 || summary.stoppedOnRateLimit;
    log[degraded ? 'warn' : 'info'](
      {
        event: 'bio_link.daily_scan.summary',
        kind: 'sys',
        outcome: degraded ? 'degraded' : 'succeeded',
        scanned: summary.scanned,
        accrued: summary.accrued,
        capped: summary.capped,
        removed: summary.removed,
        unreadable: summary.unreadable,
        unknown: summary.unknown,
        failed: summary.failed,
        stopped_on_rate_limit: summary.stoppedOnRateLimit,
        duration_ms: summary.durationMs,
      },
      'bio link daily scan completed'
    );
  }
  return summary;
}
