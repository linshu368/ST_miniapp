import { matchesLobbyCategory, type LobbyDirectoryQuery } from '@miniapp/shared';

interface FilterableCard {
  name: string;
  description: string;
  creator: string;
  tags: unknown;
  creation: { card_format: string } | null;
}

const lower = (value: unknown) => (typeof value === 'string' ? value.toLowerCase() : '');

/**
 * 命中打分：数字越大越精确，0 = 不命中。
 * 名字完整 > 名字开头 > 名字包含 > 标签完整 > 标签包含 > 作者 > 简介
 */
function scoreMatch(card: FilterableCard, needle: string): number {
  const name = lower(card.name);
  if (name === needle) return 100;
  if (name.startsWith(needle)) return 80;
  if (name.includes(needle)) return 60;
  const tags = Array.isArray(card.tags) ? card.tags.map(lower) : [];
  if (tags.includes(needle)) return 50;
  if (tags.some((tag) => tag.includes(needle))) return 40;
  if (lower(card.creator).includes(needle)) return 30;
  if (lower(card.description).includes(needle)) return 20;
  return 0;
}

/** 分区、分类、搜索都在服务端筛：客户端手里只有翻到过的卡。搜索按命中程度排，同分保持原顺序。 */
export function filterLobbyDirectory<T extends FilterableCard>(
  ordered: readonly T[],
  { zone, category, q }: Pick<LobbyDirectoryQuery, 'zone' | 'category' | 'q'>
): T[] {
  const cards = ordered.filter(
    (card) =>
      (!zone || (card.creation?.card_format === 'advanced') === (zone === 'world')) &&
      (!category || matchesLobbyCategory(card.tags as string[] | null, category))
  );
  const needle = q?.toLowerCase();
  if (!needle) return cards;
  return cards
    .map((card) => ({ card, score: scoreMatch(card, needle) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ card }) => card);
}
