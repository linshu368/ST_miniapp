import { z } from 'zod';
import type { CharacterSummary, ContinuationMark } from './characters';
import type { MemoryBarState } from '../memory-bar';
import type { ReplyStylePreferences } from './reply-style-options';

/**
 * 续章：玩家把一段聊到一定轮数的对话公开，别人从这里接着玩。对接手者它就是一张卡（带「续章」标记）。
 * 规则与数据库 migration 20261222_continuations_*.sql 同步，改一处要两处一起改。
 */
export const CONTINUATION_MIN_STORY_TURNS = 40;
/** 接手来的会话，接手后自己再聊这么多轮才能再分享 */
export const CONTINUATION_RESHARE_OWN_TURNS = 100;
export const CONTINUATION_EXPOSED_TURN_OPTIONS = [1, 4, 6] as const;
export type ContinuationExposedTurns = (typeof CONTINUATION_EXPOSED_TURN_OPTIONS)[number];
export const DEFAULT_CONTINUATION_EXPOSED_TURNS: ContinuationExposedTurns = 4;
export const CONTINUATION_TITLE_MAX_LENGTH = 20;
export const CONTINUATION_DESCRIPTION_MAX_LENGTH = 60;
export const CONTINUATION_SHARE_REWARD_RATE = 0.15;
/** 分享图标上的「15%」角标：按账号点满这么多次后不再显示 */
export const CONTINUATION_BADGE_TAP_LIMIT = 3;
export const CONTINUATION_BADGE_MARK_KEY = 'continuation_share.badge_tap';
/** 文风偏好多套：每人最多几套、名字和正文上限（与 app_core.user_prose_presets 的 CHECK 同步） */
export const PROSE_PRESET_MAX_COUNT = 10;
export const PROSE_PRESET_NAME_MAX_LENGTH = 20;
export const PROSE_PRESET_INSTRUCTIONS_MAX_LENGTH = 2500;

export type ContinuationStatus = 'public' | 'withdrawn' | 'taken_down';

/**
 * 续章链接：Telegram 用 startapp=ct_<id> 打开小程序，Web / Android 用 /characters?continuation=<id>；
 * 两边进来都在大厅打开这张续章的详情。
 */
export const CONTINUATION_START_PARAM_PREFIX = 'ct_';
export const CONTINUATION_LINK_QUERY_KEY = 'continuation';
const LINK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseContinuationLinkId(value: string | null | undefined): string | null {
  if (!value) return null;
  const id = value.startsWith(CONTINUATION_START_PARAM_PREFIX)
    ? value.slice(CONTINUATION_START_PARAM_PREFIX.length)
    : value;
  return LINK_ID.test(id) ? id.toLowerCase() : null;
}

/** 分享者勾选带上的设定。卡上的 5 项接手时自动挂到这张续章上；玩法 5 项只在「TA 还这样玩」里供接手者点用。 */
export const CONTINUATION_CARD_SETTING_KEYS = [
  'character_notes',
  'persona',
  'status_bar_detail',
  'memory_request',
  'reply_guide_off',
] as const;
export type ContinuationCardSettingKey = (typeof CONTINUATION_CARD_SETTING_KEYS)[number];
export const CONTINUATION_PLAY_SETTING_KEYS = [
  'reply_styles',
  'word_count',
  'drive_mode',
  'narrative_person',
  'prose',
] as const;
export type ContinuationPlaySettingKey = (typeof CONTINUATION_PLAY_SETTING_KEYS)[number];

export interface ContinuationSummary extends CharacterSummary {
  kind: 'continuation';
  continuation: ContinuationMark;
}

/** 分享者自己的续章：只给本人看的状态、接手人数和收益 */
export interface MyContinuationSummary extends ContinuationSummary {
  status: ContinuationStatus;
  fork_count: number;
  earned_credits: number;
  created_at: string;
  /** 小程序深链（t.me/...?startapp=ct_<id>）；机器人信息暂不可用时为 null，Web / Android 自己拼网页链接 */
  telegram_link: string | null;
}

// ==== GET /api/v1/conversations/:id 里的 continuation_share ====
export type ContinuationShareBlockReason =
  | 'turns_not_enough'
  | 'own_turns_not_enough'
  | 'card_not_public'
  | 'test_session'
  | 'continuation_unavailable';

export interface ConversationContinuationShare {
  story_turns: number;
  /** 接手来的会话：接手后自己聊的轮数；普通会话等于 story_turns */
  own_turns: number;
  can_share: boolean;
  reason: ContinuationShareBlockReason | null;
  /** 还差几轮能分享（能分享时为 0） */
  remaining_turns: number;
  /** 「15%」角标还显示吗（按账号点满 3 次后不显示） */
  show_badge: boolean;
}

// ==== POST /api/v1/conversations/:id/continuations ====
export const PublishContinuationRequestSchema = z
  .object({
    /** 不确定是否成功时用同一个重试；新的一次点发布换新的 */
    request_id: z.string().uuid(),
    title: z.string().trim().max(CONTINUATION_TITLE_MAX_LENGTH).optional(),
    description: z.string().trim().max(CONTINUATION_DESCRIPTION_MAX_LENGTH).optional(),
    cover_asset_id: z.string().uuid(),
    exposed_turns: z.union([z.literal(1), z.literal(4), z.literal(6)]),
    recommended_model_id: z.string().trim().min(1).max(200).nullable(),
    /** 带上哪些设定；值由后端按分享者当前的设置读取，不信任客户端传值 */
    include: z
      .object({
        character_notes: z.boolean(),
        persona: z.boolean(),
        status_bar_detail: z.boolean(),
        memory_request: z.boolean(),
        reply_guide_off: z.boolean(),
        reply_styles: z.boolean(),
        word_count: z.boolean(),
        drive_mode: z.boolean(),
        narrative_person: z.boolean(),
        prose: z.boolean(),
      })
      .strict(),
  })
  .strict();
export type PublishContinuationRequest = z.infer<typeof PublishContinuationRequestSchema>;

/** 发布前预览：分享者当前在这张卡上的设置（抽屉里逐项显示，能关掉） */
export interface ContinuationSharePreviewData {
  share: ConversationContinuationShare;
  default_title: string;
  base_cover_url: string;
  settings: ContinuationSettingsView;
  recommended_model_id: string | null;
  /** 分享者自己的几个名字（故事名、昵称、TG 名）：发布时都换成 {{user}}，预览里先标出来给 TA 看 */
  sharer_names: string[];
}

export interface PublishContinuationData {
  continuation: ContinuationSummary;
  /** 同 MyContinuationSummary.telegram_link */
  telegram_link: string | null;
}

/** 展示用的设定（名字已换成 {{user}}，前端照常替换成当前玩家的名字） */
export interface ContinuationSettingsView {
  card: {
    character_notes?: string | null;
    persona?: { name: string; description: string } | null;
    status_bar_detail?: unknown;
    memory_request?: string | null;
    reply_guide_off?: boolean;
  };
  play: {
    reply_styles?: ReplyStylePreferences | null;
    word_count?: string | null;
    drive_mode?: string | null;
    narrative_person?: string | null;
    prose?: string | null;
  };
}

// ==== GET /api/characters/:id 对续章返回 continuation 块 ====
export interface ContinuationTurnPreview {
  turn_index: number;
  user_input: string;
  assistant_reply: string;
  postprocess_version: number | null;
  rich_reply_metadata: Record<string, unknown> | null;
}

export interface ContinuationDetail {
  base_character: {
    id: string;
    name: string;
    avatar_url: string;
    /** 原卡还公开吗；不公开时不出「基于 xx」的跳转 */
    available: boolean;
  };
  sharer_name: string;
  /** 分享者的作者空间；没有公开作品时缺省 */
  sharer_creator_id?: string;
  story_turns: number;
  exposed_turns: ContinuationExposedTurns;
  /** 只给分享者本人；别人看到的永远是 public */
  status: ContinuationStatus;
  is_sharer: boolean;
  recommended_model_id: string | null;
  memory_bar: MemoryBarState | null;
  status_text: string | null;
  turns: ContinuationTurnPreview[];
  settings: ContinuationSettingsView;
}

// ==== GET /api/characters/:id/continuations ====
export const ListCharacterContinuationsQuerySchema = z
  .object({
    sort: z.enum(['hot', 'new']).default('hot'),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(30).default(12),
  })
  .strict();
export type ListCharacterContinuationsQuery = z.infer<typeof ListCharacterContinuationsQuerySchema>;
export interface ListCharacterContinuationsData {
  /** 公开续章总数（「玩家的续章 · N」）；不是接手人数 */
  total: number;
  continuations: ContinuationSummary[];
  has_more: boolean;
}

// ==== GET /api/continuations 大厅里的续章 ====
// 带 q 是搜索（和本地卡的结果合在一起，类型筛选在前端）；不带 q 是分类条「续章」，给出全部公开续章。
export const CONTINUATION_SEARCH_QUERY_MAX_LENGTH = 40;
export const CONTINUATION_LOBBY_LIMIT = 100;
export const SearchContinuationsQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(CONTINUATION_SEARCH_QUERY_MAX_LENGTH).optional(),
    sort: z.enum(['hot', 'new']).default('hot'),
    limit: z.coerce.number().int().min(1).max(CONTINUATION_LOBBY_LIMIT).default(30),
  })
  .strict();
export type SearchContinuationsQuery = z.infer<typeof SearchContinuationsQuerySchema>;
export interface SearchContinuationsData {
  continuations: ContinuationSummary[];
}

// ==== GET /api/creators/:id/continuations 作者空间「续章」一栏（page 同作者空间） ====
export interface PublicCreatorContinuationsData {
  continuations: ContinuationSummary[];
  page: number;
  has_more: boolean;
}

// ==== POST /api/continuations/badge-tap ====
export interface ContinuationBadgeTapData {
  show_badge: boolean;
}

// ==== POST /api/continuations/:id/adopt ====
export const AdoptContinuationSettingRequestSchema = z
  .object({ key: z.enum(CONTINUATION_PLAY_SETTING_KEYS) })
  .strict();
export type AdoptContinuationSettingRequest = z.infer<typeof AdoptContinuationSettingRequestSchema>;
/** previous：用上之前的值，前端在本页留着，「再点换回」用现有设置接口写回 */
export type AdoptContinuationSettingData =
  | { key: 'reply_styles'; previous: ReplyStylePreferences }
  | { key: 'word_count'; previous: string | null }
  | { key: 'drive_mode'; previous: string | null }
  | { key: 'narrative_person'; previous: string | null }
  | { key: 'prose'; previous: { active_preset_id: string | null } };

// ==== 分享者管理：PATCH /api/creator/continuations/:id、POST …/withdraw、POST …/republish ====
export const UpdateContinuationRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(CONTINUATION_TITLE_MAX_LENGTH).optional(),
    description: z.string().trim().max(CONTINUATION_DESCRIPTION_MAX_LENGTH).optional(),
    cover_asset_id: z.string().uuid().optional(),
  })
  .strict()
  .refine(
    (v) => v.title !== undefined || v.description !== undefined || v.cover_asset_id !== undefined,
    {
      message: 'title、description 或 cover_asset_id 至少提供一个',
    }
  );
export type UpdateContinuationRequest = z.infer<typeof UpdateContinuationRequestSchema>;
export interface UpdateContinuationData {
  continuation: MyContinuationSummary;
}
export interface ListMyContinuationsData {
  continuations: MyContinuationSummary[];
}

// ==== 文风偏好多套：GET/POST /api/v1/prose-presets、PATCH/DELETE /api/v1/prose-presets/:id（DELETE 回列表）、POST /api/v1/prose-presets/activate ====
export interface ProsePreset {
  id: string;
  name: string;
  instructions: string;
  is_active: boolean;
  /** 从哪张续章采用来的；自己建的为 null */
  source_continuation_id: string | null;
}
export interface ListProsePresetsData {
  presets: ProsePreset[];
}
export const SaveProsePresetRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(PROSE_PRESET_NAME_MAX_LENGTH),
    instructions: z.string().trim().min(1).max(PROSE_PRESET_INSTRUCTIONS_MAX_LENGTH),
    activate: z.boolean().optional(),
  })
  .strict();
export type SaveProsePresetRequest = z.infer<typeof SaveProsePresetRequestSchema>;
export const ActivateProsePresetRequestSchema = z
  .object({ preset_id: z.string().uuid().nullable() })
  .strict();
export type ActivateProsePresetRequest = z.infer<typeof ActivateProsePresetRequestSchema>;
export interface SaveProsePresetData {
  preset: ProsePreset;
}

// ==== 业务错误码（HTTP 状态见后端 continuations/errors.ts） ====
export type ContinuationErrorCode =
  | 'CONTINUATION_TURNS_NOT_ENOUGH'
  | 'CONTINUATION_OWN_TURNS_NOT_ENOUGH'
  | 'CONTINUATION_LAST_TURN_INCOMPLETE'
  | 'CONTINUATION_CARD_NOT_PUBLIC'
  | 'CONTINUATION_TEST_SESSION'
  | 'CONTINUATION_COVER_REQUIRED'
  | 'CONTINUATION_UNAVAILABLE'
  | 'CONTINUATION_TAKEN_DOWN'
  | 'CONTINUATION_REQUEST_CONFLICT'
  | 'CONTINUATION_FORK_RATE_LIMITED'
  | 'CONTINUATION_SETTING_MISSING'
  | 'PROSE_PRESET_LIMIT'
  | 'PROSE_PRESET_NOT_FOUND'
  | 'PERSONA_LIMIT';
