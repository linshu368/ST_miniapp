import {
  LOBBY_DIRECTORY_HEAD_SIZE,
  LobbyCardIdsSchema,
  LobbyDirectoryQuerySchema,
  matchesLobbyCategory,
  type CharacterSummary,
  type GetCharactersData,
  type LobbyDirectoryData,
  type LobbySort,
} from '@miniapp/shared';

/** 榜单：两个分区各有几张上榜的排前面，后面还是全部的卡 */
const RANKED: Partial<Record<LobbySort, number>> = { daily: 3, weekly: 5, monthly: 7 };

function ordered(cards: CharacterSummary[], sort: LobbySort): CharacterSummary[] {
  if (sort === 'latest') return [...cards].reverse();
  const count = RANKED[sort];
  if (!count) return cards;
  const lead = [false, true].flatMap((world) =>
    cards.filter((card) => Boolean(card.card_format) === world).slice(-count)
  );
  return [...lead, ...cards.filter((card) => !lead.includes(card))];
}

/** 参数不合法返回 null，与真后端的 400 对应 */
export function lobbyDirectory(
  cards: CharacterSummary[],
  input: Record<string, string>
): LobbyDirectoryData | null {
  const query = LobbyDirectoryQuerySchema.safeParse(input);
  if (!query.success) return null;
  const { sort, zone, category, q } = query.data;
  const listed = ordered(cards, sort).filter(
    (card) =>
      (!zone || Boolean(card.card_format) === (zone === 'world')) &&
      (!category || matchesLobbyCategory(card.personality_tags, category)) &&
      (!q ||
        [card.name, card.author_name, card.description, ...card.personality_tags].some((text) =>
          text.includes(q)
        ))
  );
  return {
    order: listed.map((card) => card.id),
    characters: listed.slice(0, LOBBY_DIRECTORY_HEAD_SIZE),
  };
}

export function lobbyCardsById(
  cards: CharacterSummary[],
  input: string | undefined
): GetCharactersData | null {
  const ids = LobbyCardIdsSchema.safeParse(input);
  if (!ids.success) return null;
  const byId = new Map(cards.map((card) => [card.id, card]));
  return { characters: ids.data.flatMap((id) => byId.get(id) ?? []) };
}
