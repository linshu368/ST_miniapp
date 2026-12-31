import { describe, expect, it } from 'vitest';
import { applyLobbyBoard, computeLobbyBoardScores, type LobbyBoardStat } from './board-ranking.js';

/** 每人权重 1，一半人聊满 5 轮 */
function stat(characterId: string, overrides: Partial<LobbyBoardStat> = {}): LobbyBoardStat {
  return {
    board: 'weekly',
    characterId,
    isWorld: false,
    ageDays: 100,
    people: 10,
    weight: 10,
    engagement: 10,
    engaged: 5,
    ...overrides,
  };
}
const order = (stats: LobbyBoardStat[]) =>
  computeLobbyBoardScores(stats)
    .sort((a, b) => b.score - a.score)
    .map((row) => row.characterId);

describe('大厅榜单打分', () => {
  it('聊得深的小卡排在人多但聊得浅的卡前面', () => {
    expect(
      order([
        stat('crowded', { people: 40, weight: 40, engagement: 16, engaged: 16 }),
        stat('deep', { people: 12, weight: 12, engagement: 26, engaged: 11 }),
      ])
    ).toEqual(['deep', 'crowded']);
  });

  it('表现一样时新卡在前，加成随上架天数减到零', () => {
    const scores = computeLobbyBoardScores([
      stat('old'),
      stat('new', { ageDays: 0 }),
      stat('expired', { ageDays: 21 }),
    ]);
    const of = (id: string) => scores.find((row) => row.characterId === id)!.score;
    expect(of('new')).toBeCloseTo(of('old') * 1.5);
    expect(of('expired')).toBeCloseTo(of('old'));
  });

  it('人数不够或没几个人聊满 5 轮的不上榜', () => {
    expect(
      order([
        stat('ok'),
        stat('few-people', { people: 4 }),
        stat('few-engaged', { engaged: 2.9 }),
        stat('daily-ok', { board: 'daily', people: 4, weight: 4, engaged: 2 }),
      ]).sort()
    ).toEqual(['daily-ok', 'ok']);
  });

  it('大世界卡只和大世界卡比平均水平', () => {
    const world = stat('world', { isWorld: true });
    const alone = computeLobbyBoardScores([world])[0]!.score;
    const mixed = computeLobbyBoardScores([
      world,
      stat('role', { people: 100, weight: 100, engagement: 300, engaged: 100 }),
    ]).find((row) => row.characterId === 'world')!.score;
    expect(mixed).toBe(alone);
  });

  it('没有数据时没有卡上榜', () => {
    expect(computeLobbyBoardScores([])).toEqual([]);
  });
});

describe('榜单排序', () => {
  const cards = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const ids = (scores: Array<[string, number]>) =>
    applyLobbyBoard(cards, new Map(scores)).map((card) => card.id);

  it('只换先后，一张不少；榜上已经下架的卡不会冒出来', () => {
    expect(
      ids([
        ['d', 2],
        ['b', 3],
        ['gone', 9],
      ])
    ).toEqual(['b', 'd', 'a', 'c']);
  });

  it('没有卡上榜时就是原来的顺序', () => {
    expect(ids([])).toEqual(['a', 'b', 'c', 'd']);
  });
});
