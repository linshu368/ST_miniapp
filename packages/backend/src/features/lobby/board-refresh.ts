import type { FastifyBaseLogger } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import {
  DirectRoomExperimentParamsSchema,
  EXP_DIRECT_ROOM_20261229_KEY,
  GROWTH_EXPERIMENTS_CONFIG_KEY,
  GrowthExperimentsConfigSchema,
} from '@miniapp/shared';
import { fetchRuntimeConfigEntry } from '../../platform/runtime-config.js';
import { computeLobbyBoardScores, LOBBY_BOARD_RULES } from './board-ranking.js';
import {
  clearLobbyBoardScoreCache,
  computeLobbyBoardStats,
  persistLobbyBoardScores,
} from './board-stats.js';
import { getNewUserFixedHeadIds } from './recommendation.js';

/**
 * 最短的榜也看 3 天，3 小时重算一次足够；聚合要扫 30 天聊天记录，不值得每小时跑。
 * 任务每小时醒一次，留 10 分钟余量，免得差几秒又多等一小时。
 */
const REFRESH_INTERVAL_MINUTES = 3 * 60 - 10;

type BoardRefreshClient = Pick<PrismaClient, '$queryRaw' | '$executeRaw' | '$transaction'>;

/** 系统直接摆到新用户面前的卡：首页固定头部，加上直进对话实验的落地卡。 */
async function loadPlacedCardIds(): Promise<string[]> {
  const [headIds, entry] = await Promise.all([
    getNewUserFixedHeadIds(),
    fetchRuntimeConfigEntry(GROWTH_EXPERIMENTS_CONFIG_KEY),
  ]);
  const experiments = GrowthExperimentsConfigSchema.safeParse(entry?.value);
  const landing = DirectRoomExperimentParamsSchema.safeParse(
    experiments.success ? experiments.data[EXP_DIRECT_ROOM_20261229_KEY]?.params.treatment : {}
  );
  return [...new Set([...headIds, ...((landing.success && landing.data.character_ids) || [])])];
}

/** 由大厅排序刷新任务在持有 advisory lock 时调用。失败只记日志，榜单沿用上一轮结果。 */
export async function refreshLobbyBoards(
  db: BoardRefreshClient,
  log: FastifyBaseLogger
): Promise<void> {
  const startedAt = Date.now();
  try {
    const [state] = await db.$queryRaw<Array<{ fresh: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM features.lobby_board_scores
        WHERE computed_at > now() - ${REFRESH_INTERVAL_MINUTES}::int * interval '1 minute'
      ) AS fresh
    `;
    if (state?.fresh) return;

    const stats = await computeLobbyBoardStats(db, await loadPlacedCardIds());
    // 30 天里一个人都没聊过只可能是取数异常，保留上一轮结果
    if (stats.length === 0) {
      log.warn({ kind: 'sys', event: 'lobby_board.skipped_empty' }, '榜单聚合结果为空，保留上一轮');
      return;
    }
    const scores = computeLobbyBoardScores(stats);
    await db.$transaction((tx) => persistLobbyBoardScores(tx, scores));
    clearLobbyBoardScoreCache();

    log.info(
      {
        kind: 'sys',
        event: 'lobby_board.completed',
        rankedCounts: Object.fromEntries(
          LOBBY_BOARD_RULES.map(({ board }) => [
            board,
            scores.filter((row) => row.board === board).length,
          ])
        ),
        durationMs: Date.now() - startedAt,
      },
      '大厅榜单刷新完成'
    );
  } catch (err) {
    log.error(
      { kind: 'sys', event: 'lobby_board.failed', err, durationMs: Date.now() - startedAt },
      '大厅榜单刷新失败，沿用上一轮结果'
    );
  }
}
