import { z } from 'zod';
import type { ContinuationDetail } from './continuations';
import { CardFormatSchema } from './creator-characters';

/** 卡片格子上的续章标记（大厅以外混排的地方：搜索、收藏、作者空间、我的创作） */
export const ContinuationMarkSchema = z.object({
  base_character_id: z.string().uuid(),
  base_character_name: z.string(),
  story_turns: z.number().int(),
});
export type ContinuationMark = z.infer<typeof ContinuationMarkSchema>;

// 列表页用的精简结构
export const CharacterSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string(),
  avatar_url: z.string(),
  personality_tags: z.array(z.string()),
  author_name: z.string(),
  is_featured: z.boolean(),
  /** 缺省 = 角色卡（旧后端不返回）。续章带 continuation 标记 */
  kind: z.enum(['card', 'continuation']).optional(),
  continuation: ContinuationMarkSchema.optional(),
  /** advanced = 大世界卡；缺省 = 纯文本卡 */
  card_format: CardFormatSchema.optional(),
});
export type CharacterSummary = z.infer<typeof CharacterSummarySchema>;

// 详情页 / 对话页用的完整结构
export interface CharacterDetail extends CharacterSummary {
  /** Public author space, available only when there are visible creator works. */
  public_creator_id?: string;
  /** 仅当前登录用户就是该卡创作者本人时为 true */
  is_owner?: boolean;
  /** 角色开场第一句话 */
  greeting: string;
  /** 创作者写给读者的补充说明（可为空） */
  creator_notes: string;
  /** 只有续章有：前情、公开的几轮、带上的设定 */
  continuation_detail?: ContinuationDetail;
}

/** 大厅榜单：日榜看近 3 天、周榜近 7 天、月榜近 30 天。只决定排序，列表里的卡和「推荐」一样全。 */
export type LobbyBoard = 'daily' | 'weekly' | 'monthly';

export const LOBBY_BOARDS: readonly LobbyBoard[] = ['daily', 'weekly', 'monthly'];

/**
 * 首页角色列表排序页签，按显示顺序排列。
 * recommended：公共质量目录；启用个人轮换的客户端另按鉴权批次投影顺序。
 * daily / weekly / monthly：上榜的排前面，后面接推荐顺序的其余全部卡。
 * latest：仅按角色最后上架时间倒序，不保留运营固定位。
 */
export type LobbySort = 'recommended' | LobbyBoard | 'latest';

export const LOBBY_SORTS: readonly LobbySort[] = ['recommended', ...LOBBY_BOARDS, 'latest'];

export function isLobbySort(value: unknown): value is LobbySort {
  return LOBBY_SORTS.includes(value as LobbySort);
}

export function isLobbyBoard(value: unknown): value is LobbyBoard {
  return LOBBY_BOARDS.includes(value as LobbyBoard);
}

export const DEFAULT_LOBBY_SORT: LobbySort = 'recommended';

/** 非法或缺省的 sort 一律落回「推荐」，保持旧调用方行为不变 */
export function parseLobbySort(value: unknown): LobbySort {
  return isLobbySort(value) ? value : DEFAULT_LOBBY_SORT;
}

// GET /api/characters 的查询参数
export interface GetCharactersQuery {
  sort?: LobbySort;
  /** Public recommended head; ids is an optional CSV to revalidate an existing head in place. */
  limit?: 12;
  ids?: string;
  /** 只要大世界卡：大厅「大世界」分区用，不必为几十张卡拉整份目录 */
  format?: 'advanced';
}

// GET /api/characters 的响应体
export interface GetCharactersData {
  characters: CharacterSummary[];
}

// GET /api/characters/:id 的响应体
export interface GetCharacterByIdData {
  character: CharacterDetail;
}

/**
 * GET /api/characters/latest-badge 与 POST /api/characters/latest-seen 的响应体。
 * 只表示「有 / 无」本轮上新，不带条数。
 */
export interface LobbyLatestBadgeData {
  has_new: boolean;
}

/** Existing conversations render their bound creator version; lobby/detail without a session show current content. */
export interface GetCharacterByIdQuery {
  session_id?: string;
}

export const PublicCreatorSpaceQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
  })
  .strict();

export interface PublicCreatorSpaceData {
  author_name: string;
  characters: (CharacterSummary & { like_count: number; favorite_count: number })[];
  page: number;
  has_more: boolean;
}
