// 自研引擎对话链路的前后端共享契约
// 方案：docs/ST_remove-MVP实施方案.md（§八 接口清单）
// 路由前缀 /api/v1/conversations 由 M3b 实现、M5 消费；鉴权统一走 requireTelegramAuth（X-Init-Data）

import type { ChatFolderSummary } from './conversation-folders';
import { z } from 'zod';
import type { ConversationContinuationShare } from './continuations';
import { splitEditableReply } from '../rich-reply-protocol';
import type { FreeZoneLimitSwitch } from './free-zone';
import type { CreatorTestTurnOptions } from './creator-test-chat';
import type { CardFormat } from './creator-characters';

// 用户级生成偏好（GET/PATCH /api/v1/generation-config）拆在 generation-config.ts，从这里一并导出。
export * from './generation-config';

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
  /** 列表页内联角色名（兼容旧后端可缺省；存在时列表行无需再发起 N+1 角色详情请求） */
  character_name?: string | null;
  /** 列表页内联角色头像 URL（已完成封面签名解析；缺失时前端回退占位） */
  character_avatar_url?: string | null;
  /** 会话显示名。创建时默认写入绑定角色的 name；用户重命名后为实值；清空则恢复为当前角色名 */
  title: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  message_count: number;
  /** null = 未置顶。置顶会话排在列表最前，多个置顶之间按此时间倒序 */
  pinned_at: string | null;
  /** 用户放入的分组；null/缺省 = 未分组（旧后端不返回该字段） */
  folder_id?: string | null;
  /** 角色卡试聊（作者调试）会话；缺省 = 普通会话。见 creator-test-chat.ts */
  creator_test?: boolean;
  /** 卡的类型；缺省 = simple。advanced 用大世界卡对话页，对话列表里显示完整名字 */
  card_format?: CardFormat;
  created_at: string;
  updated_at: string;
}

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
  | 'upstream_timeout'
  /** 403：Web 游客聊满 5 轮或生成满 10 次，要注册后再聊 */
  | 'guest_turn_limit'
  /** 503：游客只能用免费模型，免费模型此刻不可用（栏目关闭/下架），请他注册 */
  | 'guest_chat_unavailable'
  /** 409：续章开头隐藏的轮次（接手者看不到）不能改写、删除或从这里开分支 */
  | 'turn_hidden'
  /** 409：这段试聊已满 8 轮（CREATOR_TEST_MAX_ROUNDS），清空或删几轮再聊 */
  | 'creator_test_round_limit'
  /** 503：试聊只用畅聊模型，畅聊此刻不可用（栏目关闭/没有在架模型），不会改用付费模型 */
  | 'creator_test_unavailable'
  /** 400：试聊参数只能用在试聊会话上 */
  | 'creator_test_not_allowed';

// ==== POST /api/v1/conversations ====

export interface CreateConversationRequest {
  character_id: string;
}

export interface CreateConversationData {
  session: ChatSession;
  /** 开场白是未单独落库的虚拟 turn 0；首轮生成后保存在 chat_history.history 快照中 */
  messages: ChatMessage[];
  /** 同 GetConversationData.continuation_share：新会话的首屏缓存就用这份返回 */
  continuation_share?: ConversationContinuationShare;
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
  /** 分享成续章的条件（只在首页返回，翻更早的页不带）；旧后端缺省 = 不显示分享入口 */
  continuation_share?: ConversationContinuationShare;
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
  /** 高级卡：点了第几条开场白。带了就由服务端取原文当玩家的话，忽略 content、不受输入长度限制 */
  opening_index?: number;
  /** 高级卡「继续剧情」：玩家没说话，让对方接着往下写；忽略 content */
  continue_story?: boolean;
  /** New UI defaults to true; omission keeps older clients on the content-only path. */
  thinking_enabled?: boolean;
  /** 只用于试聊会话：试聊里选的畅聊模型和改过的「自定义」 */
  creator_test?: CreatorTestTurnOptions;
}

/** 重生成只作用于最后一轮，轮次由后端判定，无需入参 */
export interface RegenerateRequest {
  /** 高级卡「续写」：保留现有回复，把新写的接在后面，存成新版本 */
  continue_reply?: boolean;
  first_token_measurement?: 'client_committed_v4';
  request_id?: string;
  thinking_enabled?: boolean;
  creator_test?: CreatorTestTurnOptions;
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
  /** 高级卡续写：这条回复原来的文字，后面的 delta 都接在它后面；reset 也退回到它 */
  continued_reply?: string;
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
        /**
         * 简洁模式改角色回复只交正文，尾部面板由服务端接回，正文里不能带面板；
         * 高级卡交整条原文。卡片类型只有服务端知道，所以这条由服务端判断。
         */
        content: z.string().min(1).max(65_536),
        /** 同时删掉更后面的各轮；同一轮的回复不动 */
        delete_following: z.boolean().optional(),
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

/**
 * 同一轮写过的各版回复，从早到晚，内容相同的只留一条。换一版 = 把当前这条改成那一版的原文（走改消息的接口），
 * 所以当前显示的是哪一版按内容对；对不上就是玩家自己改过。
 */
export interface GetReplyVersionsData {
  versions: string[];
}
