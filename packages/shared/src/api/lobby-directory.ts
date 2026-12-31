import { z } from 'zod';
import { isLobbyCategoryId } from '../lobby-categories';
import { LOBBY_SORTS, type CharacterSummary, type LobbySort } from './characters';
import { LOBBY_ROTATION_HEAD_SIZE } from './lobby-recommendation';

/** 打开任何一个列表先给这么多张：两列手机上约两屏，和「推荐」首屏一致。 */
export const LOBBY_DIRECTORY_HEAD_SIZE = LOBBY_ROTATION_HEAD_SIZE;
/** 往下翻时一次取的张数 */
export const LOBBY_CARDS_PAGE_SIZE = 24;

/** GET /api/characters/directory：一个列表的完整顺序，加上最前面几张卡的内容。 */
export const LobbyDirectoryQuerySchema = z.object({
  sort: z.enum(LOBBY_SORTS as [LobbySort, ...LobbySort[]]),
  /** 缺省 = 两个分区都要（搜索不分区） */
  zone: z.enum(['character', 'world']).optional(),
  category: z.string().refine(isLobbyCategoryId).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  /** 只对「推荐」有用：冷启动卡随机排，同一次打开里带同一个种子，重新读取时列表不会跳 */
  seed: z.coerce.number().int().min(0).max(0xffff_ffff).optional(),
});
export type LobbyDirectoryQuery = z.infer<typeof LobbyDirectoryQuerySchema>;

export interface LobbyDirectoryData {
  /** 全部卡的 id，按显示顺序。其余卡的内容翻到时再按 id 取，所以不会重复也不会漏。 */
  order: string[];
  /** 与 order 开头一一对应 */
  characters: CharacterSummary[];
}

/** GET /api/characters/cards?ids=…：按 id 取卡，已下架的不返回。 */
export const LobbyCardIdsSchema = z
  .string()
  .max(LOBBY_CARDS_PAGE_SIZE * 37 - 1)
  .transform((csv) => csv.split(','))
  .pipe(z.array(z.string().uuid()).min(1).max(LOBBY_CARDS_PAGE_SIZE));

/** 榜单和「最新」顺序固定，可以公共缓存；「推荐」和搜索不缓存。 */
export function isCacheableLobbyDirectory({ sort, q }: LobbyDirectoryQuery): boolean {
  return sort !== 'recommended' && !q;
}
export const LOBBY_PUBLIC_CACHE_CONTROL =
  'public, max-age=60, s-maxage=60, stale-while-revalidate=60';
