import type { CharacterSummary } from '@miniapp/shared';

import { isWorldCard } from '@/lib/lobby-zone';

/** 创作页的收藏、我的创作里，两种卡分开看 */
export type CardKind = 'characters' | 'world';
type CardSpace = 'favorites' | 'created';
type KindOf = Pick<CharacterSummary, 'card_format'>;

// 只在这次打开期间记着：进对话、去编辑再回来的地址不带分类，靠它停在刚才那一种
const last: Partial<Record<CardSpace, CardKind>> = {};

export function rememberCardKind(space: CardSpace, kind: CardKind): void {
  last[space] = kind;
}

export function ofCardKind(kind: CardKind) {
  return (card: KindOf) => isWorldCard(card) === (kind === 'world');
}

/** 地址里写明的优先，其次是上次看的；都没有就看角色，只有大世界卡的人直接看大世界 */
export function readCardKind(
  space: CardSpace,
  fromUrl: string | null,
  cards: readonly KindOf[]
): CardKind {
  if (fromUrl === 'characters' || fromUrl === 'world') return fromUrl;
  return last[space] ?? (cards.length > 0 && cards.every(isWorldCard) ? 'world' : 'characters');
}
