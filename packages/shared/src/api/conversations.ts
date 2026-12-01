// 自研引擎对话链路的前后端共享契约
// 方案：docs/ST_remove-MVP实施方案.md（§八 接口清单）
// 路由前缀 /api/v1/conversations 由 M3b 实现、M5 消费；鉴权统一走 requireTelegramAuth（X-Init-Data）

import type { PreferredWordCount } from './settings';
import type { ChatFolderSummary } from './conversation-folders';
import { z } from 'zod';
import { splitEditableReply } from '../rich-reply-protocol';
import {
  ReplyStylePreferencesSchema,
  type ReplyStylePreferences,
  type PublicReplyStyleOption,
} from './reply-style-options';
import type { PublicWordCountTiers } from './word-count-tiers';
import { DriveModeIdSchema, type PublicDriveModes } from './drive-modes';
import type { FreeZoneLimitSwitch } from './free-zone';

// ==== 领域对象 ====

export type ChatMessageRole = 'user' | 'assistant';

export type ChatMessageStatus = 'streaming' | 'complete' | 'interrupted' | 'failed';

/** Maximum provider-exposed reasoning characters forwarded or retained for one turn. */
export const MAX_CONVERSATION_REASONING_LENGTH = 65_536;

export interface ChatMessage {
  id: string;
  /** Local presentation changes never rewrite generation/billing facts. */
  edit_version?: number;
  deleted?: boolean;
  /** Frozen text inherited from a branch point; never a new generation or charge. */
  inherited?: boolean;
  /** Owner feedback on this reply version within this conversation; absent means not liked. */
  liked?: boolean;
  /** Optional caller correlation UUID; identifies a pending request before SSE start. */
  request_id?: string;
  session_id: string;
  /** 用户主动发起的逻辑轮次从 1 递增；开场白是 API 虚拟消息，使用 turn_index = 0 */
  turn_index: number;
  role: ChatMessageRole;
  /** 重生成版本号：一轮的 user/assistant 投影共用 revision，最大 revision 是当前版本 */
  revision: number;
  content: string;
  /** Public reasoning recovered for an active reply; absent on legacy messages. */
  reasoning?: string;
  status: ChatMessageStatus;
  error_code: string | null;
  finish_reason: string | null;
  /** 生成时的模型快照，仅 assistant 消息有值。改配置后历史输出仍可解释（总方案决策 10） */
  model_id: string | null;
  /**
   * 这一轮每轮扣多少星尘（开轮时定下的档位价，仅 assistant 消息）；0 表示免费轮（畅聊等）。
   * 缺省表示不知道：旧后端、继承的历史、本地流式占位。前端据此在「免费 → 付费」那一轮前加分隔线。
   */
  credits_per_turn?: number;
  /**
   * 展示规则发布版本。缺失或 null 都表示这条消息继续用原来的 Markdown；
   * 旧 producer 不写该字段时不能拿当前线上版本顶上。
   */
  postprocess_version?: number | null;
  created_at: string;
}

export interface ChatSession {
  /** Creator card version fixed at first real user turn; empty/official chats may be null. */
  character_version_id?: string | null;
  id: string;
  /** Present only for a conversation started from an existing reply. */
  branch?: {
    source_session_id: string | null;
    source_turn_index: number;
    inherited_turns: number;
  };
  character_id: string;
  /** 会话显示名。创建时默认写入绑定角色的 name；用户重命名后为实值；清空则恢复为当前角色名 */
  title: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  message_count: number;
  /** null = 未置顶。置顶会话排在列表最前，多个置顶之间按此时间倒序 */
  pinned_at: string | null;
  /** 用户放入的分组；null/缺省 = 未分组（旧后端不返回该字段） */
  folder_id?: string | null;
  created_at: string;
  updated_at: string;
}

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
  pref_custom_instructions: string | null;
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
    pref_custom_instructions: z.string().nullable(),
  })
  .strict();

/**
 * 本域的业务错误码，配合 envelope 的 fail(code, message) 使用。
 * 余额不足与并发占用在 SSE 首字节写出之前判定，所以仍以 HTTP 状态码返回 JSON 错误体，
 * 不会以 stream 事件的形式出现。
 */
export type ConversationErrorCode =
  | 'first_token_timeout'
  | 'fallback_first_token_timeout'
  | 'primary_first_token_timeout'
  | 'session_not_found'
  | 'character_not_found'
  /** 409：该会话已有一条 status='streaming' 的 assistant 消息尚未收口 */
  | 'session_busy'
  /** 402：余额不足，响应体形状见 models.ts 的 InsufficientBalanceErrorResponse */
  | 'insufficient_balance'
  /** 只允许对最后一轮重生成，且该轮必须含 user 消息（本轮决策 5） */
  | 'regenerate_not_allowed'
  | 'branch_not_allowed'
  | 'branch_request_conflict'
  | 'branch_rate_limited'
  | 'reply_like_not_allowed'
  | 'message_change_not_allowed'
  | 'message_change_conflict'
  | 'upstream_error'
  | 'upstream_timeout';

// ==== POST /api/v1/conversations ====

export interface CreateConversationRequest {
  character_id: string;
}

export interface CreateConversationData {
  session: ChatSession;
  /** 开场白是未单独落库的虚拟 turn 0；首轮生成后保存在 chat_history.history 快照中 */
  messages: ChatMessage[];
}

// ==== GET /api/v1/conversations ====

export interface ListConversationsQuery {
  /** 传入则只返回该角色下的会话；不传返回跨角色的全部会话 */
  character_id?: string;
  limit?: number;
  offset?: number;
  /** 分组 id；`none` = 只看未分组；不传 = 全部 */
  folder?: string;
  /** 按对话名搜索（不区分大小写，1–30 字）；与 folder 同时传时以搜索为准、不限分组 */
  q?: string;
  /** 管理模式的快捷筛选：short = 只聊了一两句（≤2 轮）；idle = 30 天没聊 */
  quick?: ConversationQuickFilter;
}

export const CONVERSATION_QUICK_FILTERS = ['short', 'idle'] as const;
export type ConversationQuickFilter = (typeof CONVERSATION_QUICK_FILTERS)[number];

/**
 * 列表恒定过滤掉 message_count = 0 的会话：进角色卡就会建会话，一句话没发的那些
 * 不是历史记录，露出来只会让列表堆满「新的对话 / 0 条」。
 * 会话仍然存在，发出第一句后自动出现在列表里。
 */

export interface ListConversationsData {
  sessions: ChatSession[];
  total: number;
  /**
   * 仅全量列表（不带 character_id）的首页（offset=0）附带，供标签栏显示数量。
   * 读取失败或迁移未执行时缺省，前端据此隐藏分组入口。
   */
  folder_summary?: ChatFolderSummary;
}

// ==== GET /api/v1/conversations/:id ====

export interface GetConversationQuery {
  limit?: number;
  /** Diagnostics only; never changes authorization or message semantics. */
  read_purpose?: ConversationReadPurpose;
  /** 向前翻页：只取 turn_index 小于该值的消息 */
  before_turn_index?: number;
}

export const CONVERSATION_ENTRY_MESSAGE_LIMIT = 6;
/** background：用户离开对话页后，后台回复胶囊在别的页面查这一轮出没出结果 */
export const ConversationReadPurposeSchema = z.enum([
  'entry',
  'older',
  'poll',
  'refresh',
  'background',
]);
export type ConversationReadPurpose = z.infer<typeof ConversationReadPurposeSchema>;

export interface GetConversationData {
  session: ChatSession;
  /** 按 turn_index 升序，同轮内 user 在前 assistant 在后 */
  messages: ChatMessage[];
  has_more: boolean;
}

// ==== POST /api/v1/conversations/:id/branch ====

export const ForkConversationRequestSchema = z
  .object({
    message_id: z.string().uuid(),
    /** Reuse this UUID after an uncertain response; a fresh click starts a new branch. */
    request_id: z.string().uuid(),
  })
  .strict();

export type ForkConversationRequest = z.infer<typeof ForkConversationRequestSchema>;
export type ForkConversationData = GetConversationData;

// ==== PUT /api/v1/conversations/:id/messages/:messageId/like ====

export const SetMessageLikeRequestSchema = z.object({ liked: z.boolean() }).strict();
export type SetMessageLikeRequest = z.infer<typeof SetMessageLikeRequestSchema>;
export interface SetMessageLikeData {
  session_id: string;
  message_id: string;
  liked: boolean;
}

// ==== PATCH /api/v1/conversations/:id ====

/**
 * 字段都可选：只传 title 是重命名，只传 pinned 是置顶/取消置顶，只传 folder_id 是移到分组，都不传是空操作。
 * title = null 是有意义的取值（恢复为当前角色名），所以「本次不改标题」只能用
 * 「不带 title 字段」表达，不能用 null 兼任。
 */
export interface UpdateConversationRequest {
  /** null 表示恢复为当前绑定角色的 name */
  title?: string | null;
  pinned?: boolean;
  /** 移到分组；null = 移出分组 */
  folder_id?: string | null;
}

export interface UpdateConversationData {
  session: ChatSession;
}

// ==== DELETE /api/v1/conversations/:id ====

/** 软删（本轮决策 4）：会话不再出现在列表，chat_history 的关联行仍可查 */
export interface DeleteConversationData {
  id: string;
}

// ==== POST /api/v1/conversations/:id/messages ====
// ==== POST /api/v1/conversations/:id/regenerate ====

export interface SendMessageRequest {
  /** Delivery measurement version for this turn, including clients that never report. */
  first_token_measurement?: 'client_committed_v4';
  /** Correlation only; not an idempotency key or a billing identifier. */
  request_id?: string;
  content: string;
  /** New UI defaults to true; omission keeps older clients on the content-only path. */
  thinking_enabled?: boolean;
}

/** 重生成只作用于最后一轮，轮次由后端判定，无需入参 */
export interface RegenerateRequest {
  first_token_measurement?: 'client_committed_v4';
  request_id?: string;
  thinking_enabled?: boolean;
}

// ==== SSE 事件契约 ====
// 上面两条路由的响应体是 text/event-stream，每个 data: 行是一个序列化后的
// ConversationStreamEvent；没有 [DONE] 哨兵，终态是 done 事件。
// 客户端实现在 frontend/src/lib/api/conversation-stream.ts，那是前端唯一的 SSE 入口。
// 通用的 OpenAI 风格流客户端与本契约不兼容：非 2xx 必须保留响应体，
// 402 的响应体里带着充值文案要用的两个金额。

/**
 * 首帧：上游接受本次生成（预检通过 + 上游 2xx）后立刻下发，早于第一个 token，
 * 让前端拿到落库后的 id 就能挂上占位气泡。
 * 在它之前失败的判定（402 / 409 / 上游拒绝）一律走 HTTP 状态码 + JSON 错误体。
 * user_message_id 在重生成时为 null（该轮的 user 消息早已存在）。
 */
export interface ConversationStreamStartEvent {
  /** Frozen public catalog ID; avoids attributing delivery to a stale client selection. */
  requested_model_id?: string;
  /** Configured delay after primary dispatch, not the actual trigger offset or fallback lifetime. */
  fallback_trigger_ms?: number;
  /** Server time spent before this event; the client subtracts it to isolate network time. */
  server_elapsed_ms?: number;
  type: 'start';
  /** Frozen total budget measured from the original user submission, never from this event. */
  first_token_deadline_ms?: number;
  turn_index: number;
  user_message_id: string | null;
  assistant_message_id: string;
  revision: number;
  /**
   * 这一轮是否显示思考过程：默认等于请求里的开关；畅聊免费模型恒为 true（关不掉思考的模型照样先想，
   * 过程要让用户看到）。不保证模型真的会吐出思考过程。
   */
  thinking_enabled?: boolean;
  /** 本轮开轮时绑定的规则版本。旧 start 事件没有该字段时按 null 解释。 */
  postprocess_version?: number | null;
  /** 选中的畅聊模型今天用满、本轮自动换了模型；回复下轻提示一句 */
  free_zone_switch?: FreeZoneLimitSwitch;
}

/** 增量：text 是本次新增的片段，不是累积全文 */
export interface ConversationStreamDeltaEvent {
  type: 'delta';
  text: string;
}

/** Provider-exposed progress only; never part of the saved roleplay answer or context. */
export interface ConversationStreamReasoningEvent {
  type: 'reasoning';
  text: string;
}

/**
 * 终态：流正常收口或被上游截断都会下发。
 * 客户端断开不会终止后端流程，后端仍跑到 [DONE] 并落库完整内容。
 */
export interface ConversationStreamDoneEvent {
  type: 'done';
  assistant_message_id: string;
  status: ChatMessageStatus;
  finish_reason: string | null;
}

/**
 * 出字后兜底：首发出字后中断或拒答，兜底模型从头重写。在兜底第一次出字（思考或正文）前下发，
 * 客户端清空这条回复已显示的正文与思考过程，之后的 reasoning / delta 是重写的内容。
 * 旧客户端不认识这个事件会忽略它（期间看到「半段 + 重写」拼在一起），done 后按落库内容（只有重写）恢复。
 */
export interface ConversationStreamResetEvent {
  type: 'reset';
}

/** 流已开始后才发生的错误。开始之前的失败一律走 HTTP 状态码 + JSON 错误体 */
export interface ConversationStreamErrorEvent {
  type: 'error';
  code: ConversationErrorCode;
  message: string;
}

export type ConversationStreamEvent =
  | ConversationStreamStartEvent
  | ConversationStreamDeltaEvent
  | ConversationStreamReasoningEvent
  | ConversationStreamResetEvent
  | ConversationStreamDoneEvent
  | ConversationStreamErrorEvent;

// ==== GET /api/v1/generation-config ====

export interface GetGenerationConfigData {
  config: UserGenerationConfig;
  /** 当前启用的回复长度档位，驱动 MiniApp「生成偏好」按钮文案与布局 */
  word_count_tiers: PublicWordCountTiers;
  /** Enabled options in operator order; no private marker or rule text. */
  reply_style_options?: PublicReplyStyleOption[];
  /** 启用的剧情模式；未配置时缺省，前端隐藏该栏目。不含规则正文。 */
  drive_modes?: PublicDriveModes;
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
    pref_custom_instructions: z.string().nullable().optional(),
  })
  .strict();

export interface PatchGenerationConfigData {
  config: UserGenerationConfig;
  word_count_tiers: PublicWordCountTiers;
  /** Enabled options in operator order; no private marker or rule text. */
  reply_style_options?: PublicReplyStyleOption[];
  drive_modes?: PublicDriveModes;
}

/** POST /api/v1/conversations/:id/cancel. The ID binds cancellation to one revision. */
export interface CancelConversationTurnRequest {
  assistant_message_id: string;
  /** Explicit intent; omitted legacy callers retain their cancellation policy. */
  reason?: 'user_stop' | 'first_token_timeout';
}

/** Returns the authoritative state; a reply completed before cancellation stays complete. */
export interface CancelConversationTurnData {
  message: ChatMessage;
}

/** Only the newest ten logical rounds; deleting messages never renumbers rounds. */
export const CHAT_MESSAGE_EDIT_ROUNDS = 10;
export const ChangeChatMessageRequestSchema = z
  .discriminatedUnion('action', [
    z
      .object({
        action: z.literal('edit'),
        role: z.enum(['user', 'assistant']),
        expected_version: z.number().int().nonnegative(),
        /** Assistant edits contain prose only; the server preserves its auxiliary panels. */
        content: z.string().min(1).max(65_536),
      })
      .strict(),
    z
      .object({
        action: z.literal('delete'),
        role: z.enum(['user', 'assistant']),
        expected_version: z.number().int().nonnegative(),
      })
      .strict(),
  ])
  .superRefine((value, ctx) => {
    if (
      value.action === 'edit' &&
      (!value.content.trim() || (value.role === 'user' && value.content.length > 8000))
    )
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '消息为空或超过长度限制' });
    if (
      value.action === 'edit' &&
      value.role === 'assistant' &&
      splitEditableReply(value.content).protectedTail
    )
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '角色回复只能编辑正文' });
  });
export type ChangeChatMessageRequest = z.infer<typeof ChangeChatMessageRequestSchema>;
export interface ChangeChatMessageData {
  session_id: string;
  message_id: string;
  role: ChatMessageRole;
  content: string;
  deleted: boolean;
  edit_version: number;
}
