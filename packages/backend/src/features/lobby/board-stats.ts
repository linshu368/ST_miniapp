/**
 * 大厅榜单分的库侧出入口：刷新任务聚合并整份落表，大厅请求只读汇总表。
 */
import type { LobbyBoard } from '@miniapp/shared';
import { prisma } from '../../lib/db.js';
import { observation } from '../../platform/observability/runtime.js';
import { LOBBY_BOARD_RULES, type LobbyBoardScore, type LobbyBoardStat } from './board-ranking.js';
import type { RankingDbClient } from './ranking-stats.js';
import { NEW_USER_FIXED_HEAD_DAYS } from './recommendation-ranking.js';

const BOARD_CACHE_TTL_MS = 60_000;

/** 注册未满保护期的用户第一次聊到这张卡：多半是首页推着去的，不全算数 */
const NEW_USER_VOTE = 0.6;
/** 而且这张卡就是系统直接摆到他面前的：几乎不说明卡好不好 */
const PLACED_CARD_VOTE = 0.1;

interface BoardStatRow {
  board: LobbyBoard;
  character_id: string;
  is_world: boolean;
  age_days: number;
  people: number;
  weight: number;
  engagement: number;
  engaged: number;
}

/**
 * placedCardIds：系统直接摆给新用户的卡（首页固定头部、直进对话实验的落地卡）。
 *
 * 不按空输入过滤：大世界卡的「继续剧情」那一轮，用户输入本来就是空串。
 */
export async function computeLobbyBoardStats(
  db: RankingDbClient,
  placedCardIds: readonly string[]
): Promise<LobbyBoardStat[]> {
  const boards = JSON.stringify(
    LOBBY_BOARD_RULES.map(({ board, windowDays }) => ({ board, window_days: windowDays }))
  );
  const longestWindow = Math.max(...LOBBY_BOARD_RULES.map((rule) => rule.windowDays));

  const rows = await db.$queryRaw<BoardStatRow[]>`
    WITH boards AS (
      SELECT board, window_days FROM jsonb_to_recordset(${boards}::jsonb) AS t(board text, window_days int)
    ),
    cards AS MATERIALIZED (
      SELECT
        c.id,
        cr.owner_user_id,
        COALESCE(cr.card_format = 'advanced', false) AS is_world,
        -- 取第一次公开的时间：下架再上架会刷新 last_listed_at，不能因此又算新卡
        COALESCE(
          (
            SELECT MIN(v.created_at) FROM app_core.character_versions v
            WHERE v.character_id = c.id AND v.audience = 'published'
          ),
          l.last_listed_at,
          c.created_at
        ) AS opened_at
      FROM app_core.characters c
      JOIN app_core.character_listings l ON l.character_id = c.id
      LEFT JOIN app_core.character_creations cr ON cr.character_id = c.id
      WHERE NOT c.is_test AND app_core.can_discover_character(c.id)
    ),
    turns AS MATERIALIZED (
      SELECT h.character_id, h.user_id, MIN(h.created_at) AS first_at
      FROM experience.chat_history h
      JOIN cards c ON c.id = h.character_id
      JOIN experience.chat_sessions s ON s.id = h.session_id
      WHERE h.created_at >= now() - ${longestWindow}::int * interval '1 day'
        AND h.status = 'success'
        AND h.assistant_reply <> ''
        AND NOT s.creator_test
        AND h.turn_index > COALESCE(s.branch_inherited_turns, 0)
        AND c.owner_user_id IS DISTINCT FROM h.user_id
        AND NOT EXISTS (
          SELECT 1 FROM experience.continuation_seed_sessions seed WHERE seed.session_id = h.session_id
        )
      GROUP BY h.character_id, h.user_id, h.session_id, h.turn_index
    ),
    votes AS MATERIALIZED (
      SELECT
        p.character_id,
        p.user_id,
        CASE
          WHEN f.first_at >= u.created_at + ${NEW_USER_FIXED_HEAD_DAYS}::int * interval '1 day'
          THEN 1.0::double precision
          WHEN p.character_id = ANY(${[...placedCardIds]}::uuid[])
          THEN ${PLACED_CARD_VOTE}::double precision
          ELSE ${NEW_USER_VOTE}::double precision
        END AS vote
      FROM (SELECT DISTINCT character_id, user_id FROM turns) p
      JOIN app_core.users u ON u.id = p.user_id
      CROSS JOIN LATERAL (
        SELECT MIN(h.created_at) AS first_at FROM experience.chat_history h
        WHERE h.character_id = p.character_id AND h.user_id = p.user_id
      ) f
    ),
    people AS (
      SELECT
        b.board,
        t.character_id,
        t.user_id,
        COUNT(*) AS turns,
        COUNT(DISTINCT (t.first_at AT TIME ZONE 'Asia/Shanghai')::date) AS active_days
      FROM boards b
      JOIN turns t ON t.first_at >= now() - b.window_days * interval '1 day'
      GROUP BY b.board, t.character_id, t.user_id
    )
    SELECT
      p.board,
      p.character_id,
      c.is_world,
      (EXTRACT(EPOCH FROM now() - c.opened_at) / 86400)::double precision AS age_days,
      COUNT(*)::int AS people,
      SUM(v.vote)::double precision AS weight,
      SUM(
        CASE WHEN p.turns >= 5
          THEN v.vote * (1 + (p.turns >= 20)::int + (p.active_days >= 2)::int)
          ELSE 0
        END
      )::double precision AS engagement,
      COALESCE(SUM(v.vote) FILTER (WHERE p.turns >= 5), 0)::double precision AS engaged
    FROM people p
    JOIN votes v ON v.character_id = p.character_id AND v.user_id = p.user_id
    JOIN cards c ON c.id = p.character_id
    GROUP BY p.board, p.character_id, c.is_world, c.opened_at
  `;

  return rows.map((row) => ({
    board: row.board,
    characterId: row.character_id,
    isWorld: row.is_world,
    ageDays: row.age_days,
    people: row.people,
    weight: row.weight,
    engagement: row.engagement,
    engaged: row.engaged,
  }));
}

/** 整份替换，调用方负责放进一个事务。 */
export async function persistLobbyBoardScores(
  db: RankingDbClient,
  scores: readonly LobbyBoardScore[]
): Promise<void> {
  const payload = JSON.stringify(
    scores.map((row) => ({
      board: row.board,
      character_id: row.characterId,
      score: row.score,
      people: row.people,
    }))
  );
  await db.$executeRaw`DELETE FROM features.lobby_board_scores`;
  await db.$executeRaw`
    INSERT INTO features.lobby_board_scores (board, character_id, score, people, computed_at)
    SELECT t.board, t.character_id, t.score, t.people, now()
    FROM jsonb_to_recordset(${payload}::jsonb) AS t(
      board text, character_id uuid, score numeric, people int
    )
    -- 聚合期间被删掉的卡不能让整份落表失败
    WHERE EXISTS (SELECT 1 FROM app_core.characters c WHERE c.id = t.character_id)
  `;
}

type BoardScores = ReadonlyMap<LobbyBoard, ReadonlyMap<string, number>>;

let cache: { at: number; value: BoardScores } | null = null;
let inflight: Promise<BoardScores> | null = null;

export function clearLobbyBoardScoreCache(): void {
  cache = null;
  inflight = null;
}

/** 读不到就当没有卡上榜，列表照推荐顺序走；失败也缓存，避免每个请求都去撞一次。 */
export async function loadLobbyBoardScores(
  board: LobbyBoard
): Promise<ReadonlyMap<string, number>> {
  if (!cache || Date.now() - cache.at >= BOARD_CACHE_TTL_MS) {
    inflight ??= readBoardScores().finally(() => {
      inflight = null;
    });
    await inflight;
  }
  return cache?.value.get(board) ?? new Map<string, number>();
}

async function readBoardScores(): Promise<BoardScores> {
  let value: BoardScores = cache?.value ?? new Map();
  try {
    const rows = await prisma.$queryRaw<
      Array<{ board: LobbyBoard; character_id: string; score: string | number }>
    >`SELECT board, character_id, score FROM features.lobby_board_scores`;
    const next = new Map<LobbyBoard, Map<string, number>>();
    for (const row of rows) {
      const scores = next.get(row.board) ?? new Map<string, number>();
      scores.set(row.character_id, Number(row.score));
      next.set(row.board, scores);
    }
    value = next;
  } catch (error) {
    observation.emit(
      'lobby.ranking_read_degraded',
      'lobby.config',
      { outcome: 'degraded', outcome_known: false, err: error },
      'warn'
    );
  }
  cache = { at: Date.now(), value };
  return value;
}
