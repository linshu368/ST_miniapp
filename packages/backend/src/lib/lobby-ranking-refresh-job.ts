import { runObservedJob } from '../platform/observability/jobs.js';
import { applyPrismaObservation } from '../platform/observability/prisma.js';
/**
 * backend / lib / lobby-ranking-refresh-job.ts
 *
 * 大厅推荐 v3 排序分的每日刷新。
 *
 * 为什么是 job 而不是查询时算：先回溯全历史确定首触前资历，再统计 80 天窗口的
 * 深度与回访。挂在读路径上，首页每次刷新都会付全历史扫描和会话切分的成本。
 *
 * 为什么走 DIRECT_URL 的独立客户端（2026-10-22）：
 * 聚合要跑几分钟，而 API 的共享池只有 connection_limit=10。滚动发布时每个副本都会在
 * 启动 30 秒后跑一轮，几个副本的长事务同时压在同一个池上就会把池占满。换成专用连接后，
 * 这段时间不再从共享额度里扣；缺 DIRECT_URL 时跳过本轮，禁止回退共享池。
 *
 * 为什么用 session advisory lock、而不是整轮包在交互式长事务里（2026-10-26）：
 * 以前 `pg_try_advisory_xact_lock` + `$transaction` 会让 Postgres 在整段聚合期间持有
 * 一个打开的事务快照（常达数分钟）。直连额度虽已隔离，长事务仍加重 vacuum/可见性与
 * 后端压力。改为 `pg_try_advisory_lock`（session 级）后：聚合用一条语句的快照，仅落表
 * 用短事务包住 INSERT+DELETE；`connection_limit=1` 保证锁与查询落在同一条连接上。
 */

import type { FastifyBaseLogger } from 'fastify';
import { PrismaClient } from '@prisma/client';
import {
  QUALIFIED_V2_QUALITY_VERSION,
  resolveQualityV2Config,
  type LobbyQualityV2Config,
} from '@miniapp/shared';
import {
  computeQualityV2Scores,
  type CardQualityV2Score,
} from '../features/lobby/quality-score-v2.js';
import {
  computeRawCardQualityV2Stats,
  persistQualityV2Scores,
} from '../features/lobby/quality-stats-v2.js';
import { resolveLobbyRankingParams } from '../features/lobby/ranking-params.js';
import {
  computeDeepExperienceStats,
  persistDeepExperienceStats,
  type DeepExperienceStat,
} from '../features/lobby/deep-experience-stats.js';
import { clearCharacterRankingScoreCache } from '../features/lobby/ranking-stats.js';
import { refreshLobbyBoards } from '../features/lobby/board-refresh.js';
import { observeBackgroundRun } from './background-observability.js';

// Recheck the shared due time hourly. A restart shortly before expiry must not
// postpone the next computation by an entire day.
const FRESHNESS_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/**
 * 启动后先跑一次把汇总表填上。首次部署时表是空的，读路径会一直退回运营顺序，
 * 所以这个延迟不宜太长；又要躲开冷启动时的其它初始化，取 30 秒。
 */
const STARTUP_DELAY_MS = 30 * 1000;

/**
 * 库侧单条语句的上限，必须在专用连接上显式抬高。
 *
 * 平台默认 statement_timeout=120s；全历史资历与窗口聚合需要独立的离线耗时预算。
 * 用 session 级 set_config（第三个参数 false），finally 里再 RESET，避免留给下轮连接。
 */
const STATEMENT_TIMEOUT_MS = 8 * 60 * 1000;

/** 落表短事务：只包 INSERT+DELETE，远小于聚合耗时 */
const PERSIST_TRANSACTION_TIMEOUT_MS = 60 * 1000;

/**
 * 短事务等连接的上限。必须小于专属池的 pool_timeout（10s）。
 * 专属池只有 1 条连接、无竞争者，5 秒足够——真等到 5 秒说明连接泄漏了。
 */
const PERSIST_MAX_WAIT_MS = 5 * 1000;

/** 专属池的连接等待超时 */
const DIRECT_POOL_TIMEOUT_S = 10;

/** advisory lock 的 key，全局唯一即可，与其它 job 不要撞 */
const ADVISORY_LOCK_KEY = 740_074;

let timerId: NodeJS.Timeout | null = null;
let startupTimerId: NodeJS.Timeout | null = null;
let isRunning = false;

/**
 * 构造指向 DIRECT_URL 的专用客户端。
 *
 * 强制 connection_limit=1：session advisory lock 依赖「锁与后续查询在同一连接」；
 * 多开连接会把锁打到 A、查询跑到 B，互斥失效。
 *
 * 缺 DIRECT_URL 时返回 null 而不是回退到共享池。
 */
function createDedicatedClient(): PrismaClient | null {
  const directUrl = process.env.DIRECT_URL?.trim();
  if (!directUrl) return null;

  let url: URL;
  try {
    url = new URL(directUrl);
  } catch {
    return null;
  }

  url.searchParams.set('connection_limit', '1');
  url.searchParams.set('pool_timeout', String(DIRECT_POOL_TIMEOUT_S));

  return applyPrismaObservation(new PrismaClient({ datasources: { db: { url: url.toString() } } }));
}

export function startLobbyRankingRefreshJob(log: FastifyBaseLogger): void {
  if (timerId || startupTimerId) return;

  const jlog = log.child({ module: 'lobby-ranking-refresh' });

  timerId = setInterval(() => {
    void runObservedJob('lobby_ranking_refresh', () => runLobbyRankingRefresh(jlog));
  }, FRESHNESS_CHECK_INTERVAL_MS);

  startupTimerId = setTimeout(() => {
    startupTimerId = null;
    void runObservedJob('lobby_ranking_refresh', () => runLobbyRankingRefresh(jlog));
  }, STARTUP_DELAY_MS);

  jlog.info({ kind: 'sys', event: 'lobby_ranking.started' }, 'Lobby ranking refresh job started');
}

export function stopLobbyRankingRefreshJob(): void {
  if (timerId) {
    clearInterval(timerId);
    timerId = null;
  }
  if (startupTimerId) {
    clearTimeout(startupTimerId);
    startupTimerId = null;
  }
}

/** 导出供手动触发使用；正常运行只由定时器调用 */
export async function runLobbyRankingRefresh(log: FastifyBaseLogger): Promise<void> {
  const observationStartedAt = performance.now();
  if (isRunning) {
    log.info({ kind: 'sys', event: 'lobby_ranking.skipped_local' }, '上一轮刷新还在跑，跳过本次');
    observeBackgroundRun({
      job: 'lobby_ranking_refresh',
      outcome: 'skipped',
      startedAt: observationStartedAt,
    });
    return;
  }

  const dedicated = createDedicatedClient();
  if (!dedicated) {
    log.error(
      { kind: 'sys', event: 'lobby_ranking.skipped_no_direct_url' },
      'DIRECT_URL 未配置或非法，跳过本轮刷新：专用连接不可用时不回退到 API 共享池'
    );
    observeBackgroundRun({
      job: 'lobby_ranking_refresh',
      outcome: 'skipped',
      startedAt: observationStartedAt,
    });
    return;
  }

  isRunning = true;
  const startedAt = Date.now();
  let lockHeld = false;
  let timeoutChanged = false;
  let outcome: 'success' | 'error' | 'skipped' = 'skipped';
  let terminalError: unknown;

  try {
    // 配置读在锁外：走 Supabase REST，与专用连接无关。
    const { params, degraded, version } = await resolveLobbyRankingParams(log);

    const lockRows = await dedicated.$queryRaw<Array<{ locked: boolean }>>`
      SELECT pg_try_advisory_lock(${ADVISORY_LOCK_KEY}::bigint) AS locked
    `;
    if (lockRows[0]?.locked !== true) {
      log.info(
        { kind: 'sys', event: 'lobby_ranking.skipped_locked' },
        '另一副本正在刷新，跳过本次'
      );
      return;
    }
    lockHeld = true;
    // 榜单有自己的刷新间隔，放在质量分的 24 小时判断之前；它失败不影响质量分。
    await refreshLobbyBoards(dedicated, log);

    // Rotation and legacy v1 keys do not affect qualified-v2 scoring. jsonb equality is order-independent.
    const v2Config = resolveQualityV2Config(params);
    const rules = JSON.stringify({
      algorithm: QUALIFIED_V2_QUALITY_VERSION,
      variance_model: 'bounded-unit-v2',
      version_audience: 'published',
      quality_v2: v2Config,
    });
    const [state] = await dedicated.$queryRaw<Array<{ fresh: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM features.lobby_ranking_refresh_state
        WHERE singleton AND completed_at > clock_timestamp() - interval '24 hours'
          AND scoring_rules->>'algorithm' = ${QUALIFIED_V2_QUALITY_VERSION}::text
          AND (${degraded}::boolean OR scoring_rules = ${rules}::jsonb)
          AND EXISTS (
            SELECT 1 FROM features.character_deep_experience_stats
          )
      ) AS fresh
    `;
    if (state?.fresh) {
      log.info(
        { kind: 'sys', event: 'lobby_ranking.skipped_fresh', durationMs: Date.now() - startedAt },
        '已有24小时内的成功评分'
      );
      return;
    }

    await dedicated.$queryRaw`
      SELECT set_config('statement_timeout', ${String(STATEMENT_TIMEOUT_MS)}, false)
    `;

    timeoutChanged = true;
    const raw = await computeRawCardQualityV2Stats(dedicated, v2Config);
    const scores = computeQualityV2Scores(raw, v2Config);
    const deepExperienceStats = await computeDeepExperienceStats(dedicated);

    // 只有完全无在线卡也无任何窗口活动时才是空结果；真正空结果保留原快照，避免异常清表。
    if (scores.length === 0 && deepExperienceStats.length === 0) {
      log.warn(
        { kind: 'sys', event: 'lobby_ranking.skipped_empty', durationMs: Date.now() - startedAt },
        '聚合结果为空，保留上一轮分数'
      );
      return;
    }

    // 落表单独短事务：避免 INSERT 成功、DELETE 失败留下半截覆盖态。
    await persistSnapshot(dedicated, scores, deepExperienceStats, v2Config, rules);

    // 提交后再让读路径失效，否则缓存可能填进还没提交的旧值
    clearCharacterRankingScoreCache();
    outcome = 'success';
    logRefreshCompleted(log, scores, deepExperienceStats, v2Config, startedAt, version, degraded);
  } catch (err) {
    outcome = 'error';
    terminalError = err;
    log.error(
      { kind: 'sys', event: 'lobby_ranking.failed', err, durationMs: Date.now() - startedAt },
      '大厅排序分刷新失败，沿用上一轮结果'
    );
  } finally {
    await releaseDedicatedClient(dedicated, lockHeld, timeoutChanged, log);
    observeBackgroundRun({
      job: 'lobby_ranking_refresh',
      outcome,
      startedAt: observationStartedAt,
      error: terminalError,
    });
  }
}

function logRefreshCompleted(
  log: FastifyBaseLogger,
  scores: readonly CardQualityV2Score[],
  deepExperienceStats: readonly DeepExperienceStat[],
  v2Config: LobbyQualityV2Config,
  startedAt: number,
  version: number | null,
  degraded: boolean
): void {
  log.info(
    {
      kind: 'sys',
      event: 'lobby_ranking.completed',
      algorithm: QUALIFIED_V2_QUALITY_VERSION,
      anchorVersion: v2Config.anchor_version,
      cardCount: scores.length,
      matureCount: scores.filter((row) => row.nEff >= v2Config.min_effective_users).length,
      zeroSampleCardCount: scores.filter((row) => row.rawTalkUsers === 0).length,
      lowCandidateCount: scores.filter((row) => row.isLowCandidate).length,
      unattendedCount: scores.filter((row) => row.isUnattended).length,
      // 同一用户可为不同卡贡献样本，这里记录 user-card 对数而非全平台去重人数。
      qualifiedUserCardCount: scores.reduce((sum, row) => sum + row.rawTalkUsers, 0),
      effectiveUserCardSum: Math.round(scores.reduce((sum, row) => sum + row.nEff, 0) * 100) / 100,
      returnObservationCount: scores.reduce((sum, row) => sum + row.rawReturnUsers, 0),
      deepExperienceCardCount: deepExperienceStats.length,
      deepExperienceSessionCount: deepExperienceStats.reduce(
        (sum, row) => sum + row.deepSessionCount,
        0
      ),
      durationMs: Date.now() - startedAt,
      windowDays: v2Config.window_days,
      paramsVersion: version,
      paramsDegraded: degraded,
    },
    '大厅排序分刷新完成'
  );
}

async function persistSnapshot(
  dedicated: PrismaClient,
  scores: readonly CardQualityV2Score[],
  deepExperienceStats: readonly DeepExperienceStat[],
  v2Config: LobbyQualityV2Config,
  rules: string
): Promise<void> {
  await dedicated.$transaction(
    async (tx) => {
      await persistQualityV2Scores(tx, scores, v2Config);
      await persistDeepExperienceStats(tx, deepExperienceStats);
      await tx.$executeRaw`
        INSERT INTO features.lobby_ranking_refresh_state (singleton, scoring_rules, completed_at)
        VALUES (true, ${rules}::jsonb, clock_timestamp())
        ON CONFLICT (singleton) DO UPDATE SET scoring_rules = EXCLUDED.scoring_rules,
          completed_at = EXCLUDED.completed_at
      `;
    },
    { timeout: PERSIST_TRANSACTION_TIMEOUT_MS, maxWait: PERSIST_MAX_WAIT_MS }
  );
}

async function releaseDedicatedClient(
  dedicated: PrismaClient,
  lockHeld: boolean,
  timeoutChanged: boolean,
  log: FastifyBaseLogger
): Promise<void> {
  if (lockHeld) {
    try {
      await dedicated.$queryRaw`SELECT pg_advisory_unlock(${ADVISORY_LOCK_KEY}::bigint)`;
    } catch (err) {
      log.warn(
        { kind: 'sys', event: 'lobby_ranking.unlock_failed', err },
        '释放排序刷新 advisory lock 失败'
      );
    }
  }
  if (timeoutChanged) {
    try {
      await dedicated.$queryRaw`SELECT set_config('statement_timeout', '120000', false)`;
    } catch {
      // The owning connection is about to close; resetting its timeout is best-effort.
    }
  }
  isRunning = false;
  try {
    await dedicated.$disconnect();
  } catch (err) {
    log.warn(
      { kind: 'sys', event: 'lobby_ranking.disconnect_failed', err },
      '释放专用数据库连接失败'
    );
  }
}
