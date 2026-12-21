import { z } from 'zod';

export const CHARACTER_WISH_MAX_LENGTH = 500;
export const CharacterWishVisibilitySchema = z.literal('public');
/** 悬赏档位：0 是免费心愿。改档位要同时改数据库函数与 CHECK。 */
export const CHARACTER_WISH_BOUNTY_TIERS = [0, 300, 1000, 3000] as const;
export const CHARACTER_WISH_REVIEW_MAX_LENGTH = 60;
export const CharacterWishBountyCreditsSchema = z.union([
  z.literal(0),
  z.literal(300),
  z.literal(1000),
  z.literal(3000),
]);
export const CharacterWishQuerySchema = z
  .object({
    scope: z.enum(['public', 'mine']).default('public'),
    sort: z.enum(['newest', 'popular', 'bounty']).default('newest'),
    /** bounty = 只看悬赏中（征集中且未到期）。 */
    filter: z.enum(['all', 'bounty']).default('all'),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    page_size: z.coerce.number().int().min(1).max(20).default(12),
  })
  .strict();
export type CharacterWishQuery = z.infer<typeof CharacterWishQuerySchema>;
export const CreateCharacterWishSchema = z
  .object({
    id: z.string().uuid(),
    body: z.string().trim().min(1, '写下你想玩什么样的角色').max(CHARACTER_WISH_MAX_LENGTH),
    visibility: CharacterWishVisibilitySchema,
    /** 发布时从余额扣下由平台托管；余额不够返回 402 INSUFFICIENT_CREDITS，心愿不发布。 */
    bounty_credits: CharacterWishBountyCreditsSchema.default(0),
    /** false = 署名，显示许愿人名字。 */
    anonymous: z.boolean().default(true),
  })
  .strict();
export type CreateCharacterWish = z.infer<typeof CreateCharacterWishSchema>;
export const SupportCharacterWishSchema = z.object({ supported: z.boolean() }).strict();
export const RespondCharacterWishSchema = z.object({ character_id: z.string().uuid() }).strict();
export const AllocateCharacterWishBountySchema = z
  .object({
    /** 客户端生成，重试保持不变：同一请求重复提交按成功处理。 */
    request_id: z.string().uuid(),
    /** 必须恰好分完；没列出的回应卡记 0。 */
    awards: z
      .array(
        z.object({ character_id: z.string().uuid(), credits: z.number().int().min(0) }).strict()
      )
      .min(1)
      .max(50),
    /** 选填的公开评价，同步到该卡评论区并标"许愿人"。 */
    reviews: z
      .array(
        z
          .object({
            character_id: z.string().uuid(),
            text: z
              .string()
              .trim()
              .min(1)
              .max(CHARACTER_WISH_REVIEW_MAX_LENGTH)
              .refine((value) => !/[\u0000-\u001F\u007F]/.test(value)),
          })
          .strict()
      )
      .max(50)
      .default([]),
  })
  .strict();
export type AllocateCharacterWishBounty = z.infer<typeof AllocateCharacterWishBountySchema>;
export const CharacterWishBountyStatusSchema = z.enum([
  'collecting',
  'allocating',
  'settled',
  'refunded',
]);
export type CharacterWishBountyStatus = z.infer<typeof CharacterWishBountyStatusSchema>;
export const CharacterWishBountySchema = z.object({
  credits: z.number().positive(),
  /** collecting 征集中 → allocating 待许愿人分配 → settled 已发放；或 refunded 已退回。 */
  status: CharacterWishBountyStatusSchema,
  collect_ends_at: z.string(),
  allocate_ends_at: z.string(),
  /** manual 许愿人分；auto 到期按轮数分；single 只有一张回应直接全给。 */
  settle_source: z.enum(['manual', 'auto', 'single']).nullable(),
});
export type CharacterWishBounty = z.infer<typeof CharacterWishBountySchema>;
export const CharacterWishCardSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string(),
  cover_url: z.string().nullable(),
  responded_at: z.string(),
  /** 当前用户是这张卡的作者。 */
  is_mine: z.boolean(),
  /** 只给许愿人看（悬赏未结清时），其余为 null。 */
  chat_turns: z.number().int().nonnegative().nullable(),
  /** 悬赏发放后公开；没分到为 null。 */
  award_credits: z.number().positive().nullable(),
  /** 许愿人分配时写的公开评价。 */
  review: z.string().nullable(),
});
export const CharacterWishSchema = z.object({
  id: z.string().uuid(),
  body: z.string(),
  visibility: CharacterWishVisibilitySchema,
  created_at: z.string(),
  is_mine: z.boolean(),
  supported: z.boolean(),
  /** Includes the person who wrote the wish; each other viewer can join once. */
  wanted_count: z.number().int().nonnegative(),
  response_count: z.number().int().nonnegative(),
  /** 署名心愿才有；匿名为 null。 */
  author: z.object({ name: z.string() }).nullable(),
  bounty: CharacterWishBountySchema.nullable(),
});
export type CharacterWish = z.infer<typeof CharacterWishSchema>;
export type CharacterWishCard = z.infer<typeof CharacterWishCardSchema>;
export const CharacterWishListDataSchema = z.object({
  items: z.array(CharacterWishSchema),
  page: z.number().int().min(1),
  page_size: z.number().int().min(1).max(20),
  total: z.number().int().nonnegative(),
  /** 心愿墙上"悬赏中"的条数（不受当前筛选影响）。 */
  open_bounty_count: z.number().int().nonnegative(),
  /** 当前用户待分配的悬赏数，"我的心愿"红点用；游客为 0。 */
  pending_allocation_count: z.number().int().nonnegative(),
});
export type CharacterWishListData = z.infer<typeof CharacterWishListDataSchema>;
export const CharacterWishDetailDataSchema = z.object({
  wish: CharacterWishSchema,
  cards: z.array(CharacterWishCardSchema),
});
export type CharacterWishDetailData = z.infer<typeof CharacterWishDetailDataSchema>;
export const CharacterWishMutationDataSchema = z.object({ wish: CharacterWishSchema });
export const CharacterWishResponseDataSchema = z.object({ linked: z.literal(true) });
export const CharacterWishWithdrawDataSchema = z.object({ withdrawn: z.literal(true) });
export const CharacterWishAllocationDataSchema = z.object({ settled: z.literal(true) });
/** 有悬赏的心愿拒绝回应/撤回/分配时的业务错误码（409）。 */
export const CHARACTER_WISH_REJECTION_CODES = {
  wish_bounty_closed: 'WISH_BOUNTY_CLOSED',
  wish_card_not_new: 'WISH_CARD_NOT_NEW',
  wish_creator_already_responded: 'WISH_ALREADY_RESPONDED',
  wish_own: 'WISH_OWN',
  wish_bounty_locked: 'WISH_BOUNTY_LOCKED',
  wish_bounty_not_allocating: 'WISH_BOUNTY_NOT_ALLOCATING',
} as const;
export type CharacterWishRejectionCode =
  (typeof CHARACTER_WISH_REJECTION_CODES)[keyof typeof CHARACTER_WISH_REJECTION_CODES];
/** 发布角色卡时关联心愿失败的原因（发布本身已经成功）。 */
export type CharacterWishLinkFailureReason =
  | 'closed'
  | 'card_not_new'
  | 'already_responded'
  | 'own_wish'
  | 'unavailable';
