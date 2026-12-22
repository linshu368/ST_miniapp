/**
 * 续章详情（卡详情抽屉、聊天页读卡）：对接手者它就是一张卡，加上前情、公开的几轮和带上的设定。
 * 调用方先用 can_use_character 判过可见性；接手人数、收益不在这里（只在「我的创作」给本人）。
 */
import {
  MemoryBarStateSchema,
  type CharacterDetail,
  type ContinuationDetail,
} from '@miniapp/shared';
import { publicAuthorName } from '../creator/public-author.js';
import { readContinuationDetail, type ContinuationDetailRow } from './repository.js';
import { toSettingsView } from './settings.js';

type ResolveAvatar = (characterId: string, avatarUrl: string) => Promise<string>;

function toDetail(
  row: ContinuationDetailRow,
  viewerId: string | null,
  baseAvatarUrl: string
): ContinuationDetail {
  const isSharer = viewerId !== null && row.sharer_user_id === viewerId;
  const memoryBar = MemoryBarStateSchema.safeParse(row.memory_bar_snapshot);
  return {
    base_character: {
      id: row.base_character_id,
      name: row.base_name,
      avatar_url: baseAvatarUrl,
      available: row.base_available,
    },
    sharer_name: publicAuthorName(row),
    ...(row.sharer_creator_id ? { sharer_creator_id: row.sharer_creator_id } : {}),
    story_turns: row.story_turns,
    exposed_turns: row.exposed_turns,
    status: isSharer ? row.status : 'public',
    is_sharer: isSharer,
    recommended_model_id: row.recommended_model_id,
    memory_bar: row.memory_bar_snapshot && memoryBar.success ? memoryBar.data : null,
    status_text: row.status_text,
    turns: row.turns,
    settings: toSettingsView(row.settings_snapshot),
  };
}

/** 不是续章返回 null。底卡不可用时不出底卡头像（避免为不可见的卡签名）。 */
export async function readContinuationCharacterDetail(
  characterId: string,
  viewerId: string | null,
  resolveAvatar: ResolveAvatar
): Promise<CharacterDetail | null> {
  const row = await readContinuationDetail(characterId);
  if (!row) return null;
  const [avatarUrl, baseAvatarUrl] = await Promise.all([
    resolveAvatar(row.id, row.avatar_url),
    row.base_available
      ? resolveAvatar(row.base_character_id, row.base_avatar_url)
      : Promise.resolve(''),
  ]);
  const detail = toDetail(row, viewerId, baseAvatarUrl);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    avatar_url: avatarUrl,
    personality_tags: Array.isArray(row.tags)
      ? row.tags.filter((tag): tag is string => typeof tag === 'string')
      : [],
    author_name: detail.sharer_name,
    ...(detail.sharer_creator_id ? { public_creator_id: detail.sharer_creator_id } : {}),
    is_featured: false,
    // 分享者自己看时不出「举报」。
    is_owner: detail.is_sharer,
    greeting: '',
    creator_notes: '',
    kind: 'continuation',
    continuation: {
      base_character_id: row.base_character_id,
      base_character_name: row.base_name,
      story_turns: row.story_turns,
    },
    continuation_detail: detail,
  };
}
