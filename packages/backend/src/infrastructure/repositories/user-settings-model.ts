import {
  normalizeTelegramAvatarUrl,
  ReplyStylePreferencesSchema,
  STORY_NAME_MAX_LENGTH,
  type ReplyStylePreferences,
  type StoredPreferredWordCount,
  type UserSettings,
} from '@miniapp/shared';
import { config } from '../../platform/config.js';
import type { EditableUserProfile, UserProfile } from './UserProfileRepository.js';

/** app_core.user_preferences 一行：用户级生成与语音偏好。 */
export interface UserPreferencesRow {
  user_id: string;
  /** NULL = 从未选择，跟随 runtime_config 的 default_tier_id（086） */
  pref_word_count: StoredPreferredWordCount;
  pref_show_options: boolean;
  pref_show_status: boolean;
  pref_show_memory: boolean;
  pref_reply_styles: ReplyStylePreferences;
  /** NULL = 从未选择，跟随 drive_mode_options 的默认档 */
  pref_drive_mode: string | null;
  /** NULL = 没选人称，不注入人称规则 */
  pref_narrative_person: string | null;
  /** NULL = 没填故事名字，故事里用 TG 名 */
  pref_story_name: string | null;
  pref_custom_instructions: string | null;
  selected_model_id: string | null;
  pref_voice_id: string | null;
  pref_voice_playback_rate: number;
  created_at: string;
  updated_at: string;
}

/** 「我的」设置接口看到的一行：users 上的资料 + user_preferences 上的偏好。 */
export type MiniappUserSettingsRow = UserPreferencesRow & Omit<UserProfile, 'updated_at'>;

const EMPTY_PROFILE: Omit<UserProfile, 'updated_at'> = {
  tg_username: null,
  tg_first_name: null,
  tg_last_name: null,
  tg_avatar_url: null,
  display_name: null,
  custom_avatar_url: null,
};

/** updated_at 取资料与偏好里较晚的一个，改昵称/头像同样算一次设置更新。 */
export function composeSettingsRow(
  preferences: UserPreferencesRow,
  profile: UserProfile | null
): MiniappUserSettingsRow {
  const { updated_at: profileUpdatedAt, ...profileFields } = profile ?? {
    ...EMPTY_PROFILE,
    updated_at: preferences.updated_at,
  };
  const updated_at =
    Date.parse(profileUpdatedAt) > Date.parse(preferences.updated_at)
      ? profileUpdatedAt
      : preferences.updated_at;
  return { ...preferences, ...profileFields, updated_at };
}

export type MutableUserSettingsFields = Partial<
  Pick<
    MiniappUserSettingsRow,
    | 'display_name'
    | 'custom_avatar_url'
    | 'pref_word_count'
    | 'pref_show_options'
    | 'pref_show_status'
    | 'pref_show_memory'
    | 'pref_reply_styles'
    | 'pref_drive_mode'
    | 'pref_narrative_person'
    | 'pref_story_name'
    | 'pref_custom_instructions'
  >
>;

export type InstructionSlotPreferencePatch = Pick<
  MutableUserSettingsFields,
  'pref_show_options' | 'pref_show_status' | 'pref_show_memory'
>;

export function pickInstructionSlotPreferences(
  update: MutableUserSettingsFields
): InstructionSlotPreferencePatch {
  return {
    ...(update.pref_show_options !== undefined
      ? { pref_show_options: update.pref_show_options }
      : {}),
    ...(update.pref_show_status !== undefined ? { pref_show_status: update.pref_show_status } : {}),
    ...(update.pref_show_memory !== undefined ? { pref_show_memory: update.pref_show_memory } : {}),
  };
}

export function omitInstructionSlotPreferences(
  update: Omit<MutableUserSettingsFields, 'pref_reply_styles'>
): Omit<MutableUserSettingsFields, keyof InstructionSlotPreferencePatch | 'pref_reply_styles'> {
  const {
    pref_show_options: _choice,
    pref_show_status: _status,
    pref_show_memory: _memory,
    ...rest
  } = update;
  return rest;
}

/** 资料字段写 users，其余写 user_preferences。 */
export function splitProfileFields<T extends MutableUserSettingsFields>(
  update: T
): { profile: EditableUserProfile; preferences: Omit<T, 'display_name' | 'custom_avatar_url'> } {
  const { display_name, custom_avatar_url, ...preferences } = update;
  return {
    profile: {
      ...(display_name !== undefined ? { display_name } : {}),
      ...(custom_avatar_url !== undefined ? { custom_avatar_url } : {}),
    },
    preferences,
  };
}

export function toUserSettings(row: MiniappUserSettingsRow): UserSettings {
  const customAvatar = row.custom_avatar_url?.trim();
  const telegramAvatar = normalizeTelegramAvatarUrl(row.tg_avatar_url);
  return {
    display_name: row.display_name,
    avatar_url: customAvatar || telegramAvatar || config.defaultUserAvatarUrl,
    avatar_source: customAvatar ? 'custom' : telegramAvatar ? 'telegram' : 'default',
    pref_word_count: row.pref_word_count,
    pref_show_options: row.pref_show_options ?? true,
    pref_show_status: row.pref_show_status ?? true,
    pref_show_memory: row.pref_show_memory ?? true,
    pref_reply_styles: normalizeReplyStylePreferences(row.pref_reply_styles),
    pref_custom_instructions: row.pref_custom_instructions,
    updated_at: row.updated_at,
  };
}

export function normalizeReplyStylePreferences(value: unknown): ReplyStylePreferences {
  const parsed = ReplyStylePreferencesSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

/**
 * 故事名字：折叠空白、去首尾，空串存 NULL；超长直接拒绝而不是截断——截掉一半的名字比报错更难察觉。
 * 按码点计数，与数据库 char_length 一致，也不会把 emoji 切成半个代理对。
 */
export function normalizeStoryName(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new Error('设置字段类型错误');
  const collapsed = value.replace(/\s+/g, ' ').trim();
  if (!collapsed) return null;
  if (Array.from(collapsed).length > STORY_NAME_MAX_LENGTH) {
    throw new Error(`名字不超过 ${STORY_NAME_MAX_LENGTH} 个字`);
  }
  return collapsed;
}

export function normalizeNullableText(value: unknown, maxLength: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new Error('设置字段类型错误');
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}
