import type {
  AllocateCharacterWishBounty,
  CharacterWish,
  CharacterWishBounty,
  CharacterWishCard,
  CharacterWishQuery,
} from '@miniapp/shared';

/** 心愿悬赏的虚构数据与规则（只覆盖页面需要的部分；真实规则在数据库函数里）。 */
export const BOUNTY_WISH_IDS = {
  open: 'a1000000-0000-4000-8000-000000000011',
  mineAllocating: 'a1000000-0000-4000-8000-000000000012',
} as const;

const DAY = 86_400_000;
type CardExtra = Partial<Pick<CharacterWishCard, 'chat_turns' | 'award_credits' | 'review'>>;

export function collectingBounty(credits: number, createdAt = Date.now()): CharacterWishBounty {
  return {
    credits,
    status: 'collecting',
    collect_ends_at: new Date(createdAt + 7 * DAY).toISOString(),
    allocate_ends_at: new Date(createdAt + 10 * DAY).toISOString(),
    settle_source: null,
  };
}

export function createWishBountyFixture() {
  const extras = new Map<string, Map<string, CardExtra>>();
  const extra = (wishId: string, cardId: string) => extras.get(wishId)?.get(cardId) ?? {};
  return {
    reset() {
      extras.clear();
    },
    /** 一条别人的征集中悬赏（署名），一条自己的待分配悬赏（两张回应卡，聊过 9 轮和 3 轮）。 */
    seed(
      wishes: Map<string, CharacterWish>,
      wishCards: Map<string, Set<string>>,
      cardIds: [string, string]
    ) {
      const now = Date.now();
      wishes.set(BOUNTY_WISH_IDS.open, {
        id: BOUNTY_WISH_IDS.open,
        body: '想玩一个嘴上刻薄、其实每次都给我留温牛奶的急诊科主任，开局是台风夜停电的值班室。',
        visibility: 'public',
        created_at: new Date(now - 30 * 60_000).toISOString(),
        is_mine: false,
        supported: false,
        wanted_count: 12,
        response_count: 0,
        author: { name: '栗子' },
        bounty: collectingBounty(1000, now - DAY),
      });
      wishes.set(BOUNTY_WISH_IDS.mineAllocating, {
        id: BOUNTY_WISH_IDS.mineAllocating,
        body: '想要一个住在海边灯塔里的笔友，信里只写天气和猫。',
        visibility: 'public',
        created_at: new Date(now - 8 * DAY).toISOString(),
        is_mine: true,
        supported: false,
        wanted_count: 4,
        response_count: 0,
        author: null,
        bounty: {
          ...collectingBounty(1000, now - 8 * DAY),
          status: 'allocating',
        },
      });
      wishCards.set(BOUNTY_WISH_IDS.mineAllocating, new Set(cardIds));
      extras.set(
        BOUNTY_WISH_IDS.mineAllocating,
        new Map([
          [cardIds[0], { chat_turns: 9 }],
          [cardIds[1], { chat_turns: 3 }],
        ])
      );
    },
    card(wish: CharacterWish, card: CharacterWishCard): CharacterWishCard {
      const more = extra(wish.id, card.id);
      const showTurns =
        wish.is_mine &&
        (wish.bounty?.status === 'collecting' || wish.bounty?.status === 'allocating');
      return {
        ...card,
        chat_turns: showTurns ? (more.chat_turns ?? 0) : null,
        award_credits: more.award_credits ?? null,
        review: more.review ?? null,
      };
    },
    list(items: CharacterWish[], query: CharacterWishQuery, now = Date.now()) {
      const open = (wish: CharacterWish) =>
        wish.bounty?.status === 'collecting' && Date.parse(wish.bounty.collect_ends_at) > now;
      const filtered = query.filter === 'bounty' ? items.filter(open) : items;
      const sorted =
        query.sort === 'bounty'
          ? [...filtered].sort(
              (a, b) =>
                (open(b) ? b.bounty!.credits : -1) - (open(a) ? a.bounty!.credits : -1) ||
                b.created_at.localeCompare(a.created_at)
            )
          : filtered;
      return {
        items: sorted,
        open_bounty_count: items.filter(open).length,
        pending_allocation_count: items.filter(
          (wish) => wish.is_mine && wish.bounty?.status === 'allocating'
        ).length,
      };
    },
    /** 手动分配：必须恰好分完；之后公开金额与评价。 */
    allocate(wish: CharacterWish, input: AllocateCharacterWishBounty): boolean {
      const bounty = wish.bounty;
      if (!wish.is_mine || bounty?.status !== 'allocating') return false;
      if (input.awards.reduce((sum, item) => sum + item.credits, 0) !== bounty.credits)
        return false;
      const cards = extras.get(wish.id) ?? new Map<string, CardExtra>();
      for (const award of input.awards)
        cards.set(award.character_id, {
          ...cards.get(award.character_id),
          award_credits: award.credits || null,
        });
      for (const review of input.reviews)
        cards.set(review.character_id, { ...cards.get(review.character_id), review: review.text });
      extras.set(wish.id, cards);
      wish.bounty = { ...bounty, status: 'settled', settle_source: 'manual' };
      return true;
    },
  };
}
