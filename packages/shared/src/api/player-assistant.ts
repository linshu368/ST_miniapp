import { z } from 'zod';
import {
  CreatorAssistantChatEventSchema,
  CreatorAssistantChatMessageSchema,
  CreatorAssistantDocDataSchema,
  CreatorAssistantManualTreeDataSchema,
  type CreatorAssistantChatEvent,
  type CreatorAssistantChatMessage,
  type CreatorAssistantDocData,
  type CreatorAssistantManualTreeData,
} from './creator-assistant.js';

/** AI玩法助手（全站玩家游玩手册 + 问答 + 自助优先按需转人工支持）共享契约。 */

export const PLAYER_ASSISTANT_DEFAULT_WELCOME =
  '你好，我是 AI玩法助手。聊天调教、自定义与工具箱、模型选择、聊崩急救，或星尘 / VIP / 免费畅聊问题直接问我就行；想看图文教程，点上面展开《秘境玩家游玩手册》。';

/** 至少完成多少轮有效问答（user -> assistant）后，才允许按需转人工支持。 */
export const PLAYER_ASSISTANT_MIN_HANDOFF_ROUNDS = 3;

export const PLAYER_ASSISTANT_HANDOFF_NOTE_MAX_CHARS = 500;

/** AI 判定确实超出自助范围且满 3 轮时，可在回复末尾附带的受控标记（前端渲染时剥离）。 */
export const PLAYER_ASSISTANT_HANDOFF_MARKER = '[[HANDOFF_AVAILABLE]]';

export const PLAYER_ASSISTANT_HANDOFF_NOTICE =
  '已为你转接人工支持，刚才与 AI玩法助手的聊天记录已同步附带。人工支持往往只在定期时间段在线，请直接前往人工支持页面留言补充情况或截图，工作人员上线后会第一时间回复。';

export const PlayerAssistantManualTreeDataSchema = CreatorAssistantManualTreeDataSchema;
export type PlayerAssistantManualTreeData = CreatorAssistantManualTreeData;

export const PlayerAssistantDocDataSchema = CreatorAssistantDocDataSchema;
export type PlayerAssistantDocData = CreatorAssistantDocData;

export const PlayerAssistantChatMessageSchema = CreatorAssistantChatMessageSchema;
export type PlayerAssistantChatMessage = CreatorAssistantChatMessage;

export const PlayerAssistantChatEventSchema = CreatorAssistantChatEventSchema;
export type PlayerAssistantChatEvent = CreatorAssistantChatEvent;

export const PlayerAssistantPageKindSchema = z.enum([
  'lobby',
  'chats',
  'profile',
  'chat',
  'support',
]);
export type PlayerAssistantPageKind = z.infer<typeof PlayerAssistantPageKindSchema>;

export const PlayerAssistantModelTierSchema = z.enum(['free_zone', 'light', 'standard', 'premium']);
export type PlayerAssistantModelTier = z.infer<typeof PlayerAssistantModelTierSchema>;

/**
 * 游玩AI助手页面只读上下文快照。
 * 严格使用 .strict() 禁止传入玩家私密聊天正文或敏感文本，只允许同步当前配置档位与开关状态。
 */
export const PlayerAssistantPageContextSchema = z
  .object({
    page: PlayerAssistantPageKindSchema,
    pathname: z.string().min(1).max(240),
    modelTier: PlayerAssistantModelTierSchema.optional(),
    modelLabel: z.string().trim().min(1).max(60).optional(),
    driveModeLabel: z.string().trim().min(1).max(40).optional(),
    wordCountLabel: z.string().trim().min(1).max(40).optional(),
    narrativePersonLabel: z.string().trim().min(1).max(40).optional(),
    enabledReplyStyleNames: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
    hasCustomInstructions: z.boolean().optional(),
    customInstructionsLength: z.number().int().min(0).max(500).optional(),
    enabledCustomStyleCount: z.number().int().min(0).max(10).optional(),
    showOptions: z.boolean().optional(),
    showMemory: z.boolean().optional(),
    thinkingSupported: z.boolean().optional(),
    thinkingEnabled: z.boolean().optional(),
    personaMode: z.enum(['default', 'none', 'persona']).optional(),
    hasCharacterNotes: z.boolean().optional(),
    statusBarSource: z.enum(['none', 'card', 'player']).optional(),
  })
  .strict();
export type PlayerAssistantPageContext = z.infer<typeof PlayerAssistantPageContextSchema>;

/**
 * 统计已完成的有效问答轮数（每一条 user 消息后出现至少一条非空 assistant 回复才计 1 轮）。
 * 前后端共用单一真源，避免连发多条未回复消息绕过 3 轮门槛。
 */
export function countPlayerAssistantCompletedRounds(
  messages: ReadonlyArray<Pick<PlayerAssistantChatMessage, 'role' | 'content'>>
): number {
  let completed = 0;
  let awaitingAssistant = false;
  for (const msg of messages) {
    if (!msg.content.trim()) continue;
    if (msg.role === 'user') {
      awaitingAssistant = true;
    } else if (msg.role === 'assistant' && awaitingAssistant) {
      completed += 1;
      awaitingAssistant = false;
    }
  }
  return completed;
}

export const PlayerAssistantChatRequestSchema = z
  .object({
    messages: z.array(PlayerAssistantChatMessageSchema).min(1).max(30),
    pageContext: PlayerAssistantPageContextSchema.optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    const last = input.messages[input.messages.length - 1];
    if (!last || last.role !== 'user') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['messages'],
        message: '请先输入你想问的问题',
      });
    }
  });
export type PlayerAssistantChatRequest = z.infer<typeof PlayerAssistantChatRequestSchema>;

export const PlayerAssistantHandoffRequestSchema = z
  .object({
    /** 客户端幂等 UUID：超时重试保持同一 ID，防止重复向客服发送多条转接记录。 */
    handoff_id: z.string().uuid('转接请求标识无效'),
    messages: z.array(PlayerAssistantChatMessageSchema).min(1).max(40),
    /** 玩家转人工时可选补充的一句留言说明。 */
    note: z
      .string()
      .trim()
      .max(
        PLAYER_ASSISTANT_HANDOFF_NOTE_MAX_CHARS,
        `补充说明最多 ${PLAYER_ASSISTANT_HANDOFF_NOTE_MAX_CHARS} 字`
      )
      .optional(),
    pageContext: PlayerAssistantPageContextSchema.optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    const rounds = countPlayerAssistantCompletedRounds(input.messages);
    if (rounds < PLAYER_ASSISTANT_MIN_HANDOFF_ROUNDS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['messages'],
        message: `请先和 AI玩法助手交流满 ${PLAYER_ASSISTANT_MIN_HANDOFF_ROUNDS} 轮后再转人工支持`,
      });
    }
  });
export type PlayerAssistantHandoffRequest = z.infer<typeof PlayerAssistantHandoffRequestSchema>;

export const PlayerAssistantHandoffDataSchema = z
  .object({
    transferred: z.literal(true),
    notice: z.string().min(1).max(400),
    support_path: z.literal('/profile/support'),
  })
  .strict();
export type PlayerAssistantHandoffData = z.infer<typeof PlayerAssistantHandoffDataSchema>;
