/**
 * 大厅日榜 / 周榜 / 月榜的打分与排序（纯函数）。
 *
 * 榜单只决定先后顺序，不决定有哪些卡：上榜的排前面，后面接推荐顺序的其余全部卡，
 * 所以数据再少列表也不会空、不会短。
 *
 * 分数看「点进来的人聊得多深」，不看人数多少：新用户首页的头几张是固定的，人数榜排出来
 * 就是首页本身，新卡永远上不去。
 */
import type { LobbyBoard } from '@miniapp/shared';

export interface LobbyBoardRule {
  board: LobbyBoard;
  windowDays: number;
  /** 上架这么多天内有加成，越新越多，到期归零 */
  newCardDays: number;
  /** 上榜至少要有这么多人聊过 */
  minPeople: number;
  /** 其中聊满 5 轮的人数（按投票权重折算） */
  minEngaged: number;
}

/** 日榜看 3 天：只看 1 天时够格的卡太少，排出来没有意义。 */
export const LOBBY_BOARD_RULES: readonly LobbyBoardRule[] = [
  { board: 'daily', windowDays: 3, newCardDays: 14, minPeople: 4, minEngaged: 2 },
  { board: 'weekly', windowDays: 7, newCardDays: 21, minPeople: 5, minEngaged: 3 },
  { board: 'monthly', windowDays: 30, newCardDays: 30, minPeople: 8, minEngaged: 5 },
];

/** 人少时往全榜平均水平拉，相当于先垫 5 个普通用户 */
const PRIOR_PEOPLE = 5;
/** 刚上架的卡最多加这么多 */
const NEW_CARD_BOOST = 0.5;

export interface LobbyBoardStat {
  board: LobbyBoard;
  characterId: string;
  /** 大世界卡和普通角色卡各自比平均水平 */
  isWorld: boolean;
  /** 上架到现在的天数 */
  ageDays: number;
  people: number;
  /** 投票权重之和 */
  weight: number;
  /** 投票权重 × 投入程度（0–3：聊满 5 轮、聊满 20 轮、隔天又来，各 1 分）之和 */
  engagement: number;
  /** 聊满 5 轮的人的投票权重之和 */
  engaged: number;
}

export interface LobbyBoardScore {
  board: LobbyBoard;
  characterId: string;
  score: number;
  people: number;
}

export function computeLobbyBoardScores(stats: readonly LobbyBoardStat[]): LobbyBoardScore[] {
  return LOBBY_BOARD_RULES.flatMap((rule) => {
    const rows = stats.filter((row) => row.board === rule.board);
    return [false, true].flatMap((isWorld) =>
      scoreZone(
        rows.filter((row) => row.isWorld === isWorld),
        rule
      )
    );
  });
}

function scoreZone(rows: readonly LobbyBoardStat[], rule: LobbyBoardRule): LobbyBoardScore[] {
  const totalWeight = rows.reduce((sum, row) => sum + row.weight, 0);
  if (totalWeight <= 0) return [];
  const average = rows.reduce((sum, row) => sum + row.engagement, 0) / totalWeight;

  return rows
    .filter((row) => row.people >= rule.minPeople && row.engaged >= rule.minEngaged)
    .map((row) => {
      const quality = (row.engagement + PRIOR_PEOPLE * average) / (row.weight + PRIOR_PEOPLE);
      const freshness = Math.min(1, Math.max(0, 1 - row.ageDays / rule.newCardDays));
      return {
        board: rule.board,
        characterId: row.characterId,
        score: quality * Math.sqrt(row.weight) * (1 + NEW_CARD_BOOST * freshness),
        people: row.people,
      };
    });
}

/** 上榜的卡按分数排前面，其余保持传入的顺序；同分也保持传入顺序，列表不来回跳。 */
export function applyLobbyBoard<T extends { id: string }>(
  ordered: readonly T[],
  scores: ReadonlyMap<string, number>
): T[] {
  const ranked = ordered
    .filter((card) => scores.has(card.id))
    .sort((a, b) => scores.get(b.id)! - scores.get(a.id)!);
  return [...ranked, ...ordered.filter((card) => !scores.has(card.id))];
}
