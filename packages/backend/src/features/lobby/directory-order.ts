import { isLobbyBoard, LOBBY_FEATURED_POSITION_COUNT, type LobbySort } from '@miniapp/shared';
import { applyLobbyBoard } from './board-ranking.js';
import { loadLobbyBoardScores } from './board-stats.js';
import { resolveLobbyFeaturedIds } from './featured.js';
import { loadCharacterRankingScores } from './ranking-stats.js';
import { buildRecommendedOrder } from './recommended-ranking.js';

const DAY_MS = 86_400_000;

/**
 * 大厅公共目录的排序。传入的底表：「最新」已按上架时间排好，其余是运营顺序；
 * 收还没取完的底表，是为了和两份分数一起取，不排队等三次。
 * 金框只在「推荐」里标。
 */
export async function orderLobbyDirectory<
  T extends { id: string; created_at: Date; listing: { last_listed_at: Date | null } | null },
>(
  sort: LobbySort,
  rows: Promise<readonly T[]>,
  /** 「推荐」用同一个种子两次排出来一样；不给就每次重排 */
  recommendedSeed?: number
): Promise<{ ordered: T[]; featuredIds: ReadonlySet<string> }> {
  if (sort === 'latest') return { ordered: [...(await rows)], featuredIds: new Set() };

  const [listed, snapshot, boardScores] = await Promise.all([
    rows,
    loadCharacterRankingScores(),
    isLobbyBoard(sort) ? loadLobbyBoardScores(sort) : undefined,
  ]);
  const cards = listed.map((row) => {
    const listedAt = row.listing?.last_listed_at ?? row.created_at;
    return listedAt instanceof Date ? { ...row, listedAtMs: listedAt.getTime() } : row;
  });

  const now = Date.now();
  // 排序分不可用（job 还没跑过第一轮，或查询失败）时保持运营顺序。
  // 不能把空结果当成「所有卡样本都是 0」——那会让整个大厅落进冷启动池被随机打乱。
  const recommended = snapshot
    ? buildRecommendedOrder({
        operatorOrdered: cards,
        scores: snapshot.scores,
        minSample: snapshot.minSample,
        protectedPrefix: LOBBY_FEATURED_POSITION_COUNT,
        // 「推荐」每次请求重排冷启动卡；榜单要稳，后面接的卡一天才换一次顺序。
        seed: isLobbyBoard(sort) ? Math.floor(now / DAY_MS) : recommendedSeed,
        now,
      })
    : [...cards];

  if (boardScores)
    return { ordered: applyLobbyBoard(recommended, boardScores), featuredIds: new Set() };
  return {
    ordered: recommended,
    featuredIds: resolveLobbyFeaturedIds({ operatorOrdered: cards, snapshot }),
  };
}
