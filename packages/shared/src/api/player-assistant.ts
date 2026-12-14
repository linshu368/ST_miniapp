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

/** 至少完成多少轮有效问答（user -> assistant）后，才允许按需转人工支持（仅统计当前连续会话阶段）。 */
export const PLAYER_ASSISTANT_MIN_HANDOFF_ROUNDS = 3;

/** 相邻两次问答间隔不超过 30 分钟视为同一连续问题阶段；超过则切分新阶段，旧阶段仅作轻量背景参考。 */
export const PLAYER_ASSISTANT_STAGE_GAP_MS = 30 * 60 * 1000;

/** 过往阶段历史参考回溯窗口（7 天内可提取简短摘要参考，更早的归档不入上下文）。 */
export const PLAYER_ASSISTANT_EARLIER_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

/** 当前连续会话阶段允许携带的最大消息条数（约 40 轮，保障十几二十分钟高频追问不丢前因后果）。 */
export const PLAYER_ASSISTANT_STAGE_MAX_MESSAGES = 80;

/** 过往历史阶段最多附带的轻量参考消息条数（约最近 3 轮）。 */
export const PLAYER_ASSISTANT_EARLIER_MAX_MESSAGES = 6;

export const PLAYER_ASSISTANT_EARLIER_MSG_MAX_CHARS = 280;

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

export const PlayerAssistantEarlierMessageSchema = z
  .object({
    role: z.enum(['user', 'assistant']),
    content: z.string().trim().min(1).max(320),
    /** 该条早期消息距离当前提问已过去的分钟数。 */
    ageMinutes: z
      .number()
      .int()
      .min(1)
      .max(60 * 24 * 30),
  })
  .strict();
export type PlayerAssistantEarlierMessage = z.infer<typeof PlayerAssistantEarlierMessageSchema>;

export interface PlayerAssistantTimedMessage {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
}

export interface PlayerAssistantTimePartition<T extends PlayerAssistantTimedMessage> {
  /** 当前连续会话阶段（相邻消息间隔 <= 30 分钟，且最新一条距今 <= 30 分钟）的完整非空消息。 */
  currentStage: T[];
  /** 间隔 > 30 分钟且在 7 天内的早期阶段消息（按时间正序）。 */
  earlierStage: T[];
  /** 当前阶段从首条提问到最新消息已持续的分钟数。 */
  stageDurationMinutes: number;
}

/**
 * 按时间间隔（而非固定轮次）划分「当前连续问题阶段」与「过往历史参考」：
 * - 玩家连续十几二十分钟追问同一问题时，全部保留在 currentStage；
 * - 间隔超过 30 分钟后再次提问自动开启新阶段，几天前的旧问答归入 earlierStage 仅作次要背景参考。
 */
export function partitionPlayerAssistantMessagesByTime<T extends PlayerAssistantTimedMessage>(
  messages: readonly T[],
  nowMs: number = Date.now()
): PlayerAssistantTimePartition<T> {
  const nonEmpty = messages.filter((m) => m.content.trim().length > 0);
  if (nonEmpty.length === 0) {
    return { currentStage: [], earlierStage: [], stageDurationMinutes: 0 };
  }

  const last = nonEmpty[nonEmpty.length - 1]!;
  if (nowMs - last.createdAt > PLAYER_ASSISTANT_STAGE_GAP_MS) {
    const earlierStage = nonEmpty.filter(
      (m) => nowMs - m.createdAt <= PLAYER_ASSISTANT_EARLIER_LOOKBACK_MS
    );
    return { currentStage: [], earlierStage, stageDurationMinutes: 0 };
  }

  let splitIdx = nonEmpty.length - 1;
  while (splitIdx > 0) {
    const curr = nonEmpty[splitIdx]!;
    const prev = nonEmpty[splitIdx - 1]!;
    if (curr.createdAt - prev.createdAt > PLAYER_ASSISTANT_STAGE_GAP_MS) {
      break;
    }
    splitIdx -= 1;
  }

  const currentStage = nonEmpty.slice(splitIdx);
  const earlierStage = nonEmpty
    .slice(0, splitIdx)
    .filter((m) => nowMs - m.createdAt <= PLAYER_ASSISTANT_EARLIER_LOOKBACK_MS);
  const firstStageTs = currentStage[0]?.createdAt ?? last.createdAt;
  const stageDurationMinutes = Math.max(0, Math.round((last.createdAt - firstStageTs) / 60_000));

  return { currentStage, earlierStage, stageDurationMinutes };
}

function clipEarlierContent(raw: string): string {
  const compact = raw.replace(/\s+/g, ' ').trim();
  if (compact.length <= PLAYER_ASSISTANT_EARLIER_MSG_MAX_CHARS) return compact;
  return `${compact.slice(0, PLAYER_ASSISTANT_EARLIER_MSG_MAX_CHARS - 1)}…`;
}

/**
 * 组装发送给大模型的按时间分层上下文：
 * - 主 `messages` 仅放当前阶段连续对话（极端超 80 条时保留本阶段首轮前 2 条起因 + 最新 78 条）；
 * - 早期阶段提炼最近最多 6 条简短摘要放入 `earlierHistory`，避免旧话题喧宾夺主。
 */
export function buildPlayerAssistantContextWindow(
  messages: readonly PlayerAssistantTimedMessage[],
  nowMs: number = Date.now()
): {
  messages: PlayerAssistantChatMessage[];
  earlierHistory: PlayerAssistantEarlierMessage[];
  stageDurationMinutes: number;
} {
  const { currentStage, earlierStage, stageDurationMinutes } =
    partitionPlayerAssistantMessagesByTime(messages, nowMs);

  const normalizedCurrent: PlayerAssistantChatMessage[] = currentStage.map((m) => ({
    role: m.role,
    content: m.content.trim().slice(0, 8000),
  }));

  const cappedCurrent =
    normalizedCurrent.length <= PLAYER_ASSISTANT_STAGE_MAX_MESSAGES
      ? normalizedCurrent
      : [
          ...normalizedCurrent.slice(0, 2),
          ...normalizedCurrent.slice(-(PLAYER_ASSISTANT_STAGE_MAX_MESSAGES - 2)),
        ];

  const earlierHistory: PlayerAssistantEarlierMessage[] = earlierStage
    .slice(-PLAYER_ASSISTANT_EARLIER_MAX_MESSAGES)
    .map((m) => ({
      role: m.role,
      content: clipEarlierContent(m.content),
      ageMinutes: Math.min(60 * 24 * 30, Math.max(1, Math.round((nowMs - m.createdAt) / 60_000))),
    }))
    .filter((m) => m.content.length > 0);

  return {
    messages: cappedCurrent,
    earlierHistory,
    stageDurationMinutes,
  };
}

export const PlayerAssistantChatRequestSchema = z
  .object({
    messages: z
      .array(PlayerAssistantChatMessageSchema)
      .min(1)
      .max(PLAYER_ASSISTANT_STAGE_MAX_MESSAGES),
    pageContext: PlayerAssistantPageContextSchema.optional(),
    earlierHistory: z
      .array(PlayerAssistantEarlierMessageSchema)
      .max(PLAYER_ASSISTANT_EARLIER_MAX_MESSAGES)
      .optional(),
    stageDurationMinutes: z
      .number()
      .int()
      .min(0)
      .max(60 * 24)
      .optional(),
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
    messages: z
      .array(PlayerAssistantChatMessageSchema)
      .min(1)
      .max(PLAYER_ASSISTANT_STAGE_MAX_MESSAGES),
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
