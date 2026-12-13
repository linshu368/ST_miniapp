// 用户级生成偏好的前后端共享契约：GET/PATCH /api/v1/generation-config 与生成链路读取的 UserGenerationConfig。
// 由 conversations.ts 统一再导出。

import { z } from 'zod';
import type { PreferredWordCount } from './settings';
import {
  ReplyStylePreferencesSchema,
  type ReplyStylePreferences,
  type PublicReplyStyleOption,
} from './reply-style-options';
import type { PublicWordCountTiers } from './word-count-tiers';
import {
  CustomReplyStyleSchema,
  MAX_CUSTOM_REPLY_STYLES,
  type CustomReplyStyle,
} from './custom-reply-styles';
import { DriveModeIdSchema, type PublicDriveModes } from './drive-modes';
import {
  NarrativePersonIdSchema,
  STORY_NAME_MAX_LENGTH,
  type PublicNarrativePersons,
} from './narrative-person';

/**
 * 用户级生成配置：对该用户所有会话生效，不做会话级覆盖（总方案决策 10）。
 * 存储于 app_core.user_preferences；公开数据不包含运营规则。
 */
export interface UserGenerationConfig {
  /**
   * 用户存下来的模型选择原值，null = 从未选过。
   * 生效模型由生成侧的 resolveModel 在目录里做一次回退解析（与 llm-proxy 同一套口径），
   * 这里刻意不提前替换成默认值，否则「用户选过」与「回退到默认」两种状态无法区分。
   */
  selected_model_id: string | null;
  pref_word_count: PreferredWordCount;
  pref_show_options: boolean;
  pref_show_status: boolean;
  pref_show_memory: boolean;
  /** Missing means no selected styles; independent boolean choices. */
  pref_reply_styles?: ReplyStylePreferences;
  /**
   * 生效的剧情模式 id（已按启用档位与默认档解析）。未配置剧情模式时缺省，
   * 此时引擎使用内置的保守规则。
   */
  pref_drive_mode?: string;
  /** 生效的叙述人称 id；null = 没选（或已停用），不注入人称规则。 */
  pref_narrative_person?: string | null;
  /** 故事里称呼玩家的名字（全局）；null = 没填，用 TG 名。 */
  pref_story_name?: string | null;
  pref_custom_instructions: string | null;
  /**
   * 用户自己加的回复风格（没删的，按创建先后，最多 5 个）。开着的 instructions 原文拼进
   * 「用户手写要求」，name 不喂。缺省 = 没有（兼容还没上线新接口的后端）。
   */
  custom_reply_styles?: CustomReplyStyle[];
}

/** 生成链路可见的用户偏好；规则窗口计数和单轮模式永不下发。 */
export const UserGenerationConfigSchema: z.ZodType<UserGenerationConfig> = z
  .object({
    selected_model_id: z.string().nullable(),
    pref_word_count: z.string(),
    pref_show_options: z.boolean(),
    pref_show_status: z.boolean(),
    pref_show_memory: z.boolean(),
    pref_reply_styles: ReplyStylePreferencesSchema.optional(),
    pref_drive_mode: DriveModeIdSchema.optional(),
    pref_narrative_person: NarrativePersonIdSchema.nullable().optional(),
    pref_story_name: z.string().max(STORY_NAME_MAX_LENGTH).nullable().optional(),
    pref_custom_instructions: z.string().nullable(),
    custom_reply_styles: z.array(CustomReplyStyleSchema).max(MAX_CUSTOM_REPLY_STYLES).optional(),
  })
  .strict();

// ==== GET /api/v1/generation-config ====

export interface GetGenerationConfigData {
  config: UserGenerationConfig;
  /** 当前启用的回复长度档位，驱动 MiniApp「生成偏好」按钮文案与布局 */
  word_count_tiers: PublicWordCountTiers;
  /** Enabled options in operator order; no private marker or rule text. */
  reply_style_options?: PublicReplyStyleOption[];
  /** 启用的剧情模式；未配置时缺省，前端隐藏该栏目。不含规则正文。 */
  drive_modes?: PublicDriveModes;
  /** 启用的叙述人称；未配置时缺省，前端隐藏「人称」和「名字」。不含规则正文。 */
  narrative_persons?: PublicNarrativePersons;
}

// ==== PATCH /api/v1/generation-config ====

/**
 * 只收用户可编辑偏好。selected_model_id 是只读镜像，改模型走 POST /api/v1/models/select——
 * 那条路由带着「切到付费模型前先查余额」的业务闸门，从这里旁路改会绕过它。
 */
export interface PatchGenerationConfigRequest {
  pref_word_count?: PreferredWordCount;
  pref_show_options?: boolean;
  pref_show_status?: boolean;
  pref_show_memory?: boolean;
  /** Partial map merge; unrelated option IDs are preserved. */
  pref_reply_styles?: ReplyStylePreferences;
  /** 必须是当前启用的剧情模式 id */
  pref_drive_mode?: string;
  /** 当前启用的人称 id；null = 取消选择 */
  pref_narrative_person?: string | null;
  /** 故事名字；空串或 null = 清空，回落 TG 名 */
  pref_story_name?: string | null;
  pref_custom_instructions?: string | null;
}

/** PATCH 字段全可选，但未知字段和非布尔开关必须拒绝。 */
export const PatchGenerationConfigRequestSchema: z.ZodType<PatchGenerationConfigRequest> = z
  .object({
    pref_word_count: z.string().optional(),
    pref_show_options: z.boolean().optional(),
    pref_show_status: z.boolean().optional(),
    pref_show_memory: z.boolean().optional(),
    pref_reply_styles: ReplyStylePreferencesSchema.optional(),
    pref_drive_mode: DriveModeIdSchema.optional(),
    pref_narrative_person: NarrativePersonIdSchema.nullable().optional(),
    pref_story_name: z.string().nullable().optional(),
    pref_custom_instructions: z.string().nullable().optional(),
  })
  .strict();

export interface PatchGenerationConfigData {
  config: UserGenerationConfig;
  word_count_tiers: PublicWordCountTiers;
  /** Enabled options in operator order; no private marker or rule text. */
  reply_style_options?: PublicReplyStyleOption[];
  drive_modes?: PublicDriveModes;
  narrative_persons?: PublicNarrativePersons;
}
