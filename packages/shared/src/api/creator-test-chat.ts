// 角色卡试聊（作者调试）：POST /api/creator/characters/:id/test-session，
// 以及试聊会话发消息 / 重写时随请求带上的 creator_test 参数。
//
// 试聊会话就是 creator_test=true 的普通会话：卡内容是编辑页当时的快照，只用畅聊模型、不扣星尘，
// 一段最多 8 轮；不带人设和补充设定；「自定义」是试聊单独的一份，只在本机保存、每轮随请求带上。

import { z } from 'zod';
import { CharacterDraftSchema } from './creator-characters';
import type { ChatMessage, ChatSession } from './conversations';
import { ReplyStylePreferencesSchema } from './reply-style-options';
import { DriveModeIdSchema } from './drive-modes';
import { NarrativePersonIdSchema, STORY_NAME_MAX_LENGTH } from './narrative-person';
import { MAX_CUSTOM_REPLY_STYLES } from './custom-reply-styles';

/** 一段试聊最多几轮（作者发几句）；删掉的轮不算，重写不算。 */
export const CREATOR_TEST_MAX_ROUNDS = 8;

/**
 * 试聊里改过的「自定义」：只放和平时不一样的项，没放的按平时。
 * 后端按 PATCH generation-config 的同一套规则校验，不合法的项丢掉、按平时，不报错。
 */
export const CreatorTestPreferencesSchema = z
  .object({
    pref_word_count: z.string().max(64).optional(),
    pref_show_options: z.boolean().optional(),
    pref_show_status: z.boolean().optional(),
    pref_show_memory: z.boolean().optional(),
    /** 和 PATCH 一样按项合并：只覆盖写到的风格。 */
    pref_reply_styles: ReplyStylePreferencesSchema.optional(),
    pref_drive_mode: DriveModeIdSchema.optional(),
    pref_narrative_person: NarrativePersonIdSchema.nullable().optional(),
    pref_story_name: z.string().max(STORY_NAME_MAX_LENGTH).nullable().optional(),
    pref_custom_instructions: z.string().max(2000).nullable().optional(),
    /** 自己加的回复风格在试聊里开或关（只认本人已有的标签）；试聊里不能新加标签。 */
    custom_reply_style_enabled: z
      .record(z.string().uuid(), z.boolean())
      .refine((value) => Object.keys(value).length <= MAX_CUSTOM_REPLY_STYLES)
      .optional(),
  })
  .strict();
export type CreatorTestPreferences = z.infer<typeof CreatorTestPreferencesSchema>;

/** 试聊会话每轮（发消息 / 重写）随请求带上；普通会话带它会被拒绝。 */
export const CreatorTestTurnOptionsSchema = z
  .object({
    /** 试聊里选的畅聊模型；null / 不是在架畅聊 = 用默认畅聊。 */
    model_id: z.string().min(1).max(200).nullable().optional(),
    preferences: CreatorTestPreferencesSchema.optional(),
  })
  .strict();
export type CreatorTestTurnOptions = z.infer<typeof CreatorTestTurnOptionsSchema>;

// ==== POST /api/creator/characters/:id/test-session ====

export const OpenCreatorTestSessionSchema = z
  .object({
    /** 编辑页当前内容（可以没保存过）；只进试聊快照，不改草稿、不改线上版本。 */
    draft: CharacterDraftSchema,
    /** true = 从头再聊（旧的一段作废）；false = 接着这一段聊，卡内容换成这次的。 */
    restart: z.boolean(),
  })
  .strict();
export type OpenCreatorTestSessionRequest = z.infer<typeof OpenCreatorTestSessionSchema>;

export interface OpenCreatorTestSessionData {
  session: ChatSession;
}
// 打开后的消息、轮数照常走 GET /api/v1/conversations/:id。

/** 背景可以写在正文里，也可以是导入的文件。 */
export function creatorTestMissingFields(
  draft: z.infer<typeof CharacterDraftSchema>
): Array<'开场白' | '背景'> {
  const missing: Array<'开场白' | '背景'> = [];
  if (!draft.opening.trim()) missing.push('开场白');
  if (!(draft.background.trim() || draft.backgroundFiles.some((file) => file.content.trim())))
    missing.push('背景');
  return missing;
}

/** 本段已用轮数：作者发出、没删掉的句子数（与后端判上限同口径）。 */
export function countCreatorTestRounds(messages: readonly ChatMessage[]): number {
  return messages.filter((message) => message.role === 'user' && !message.deleted).length;
}
