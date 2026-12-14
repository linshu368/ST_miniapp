import { createHash } from 'node:crypto';
import {
  PLAYER_ASSISTANT_HANDOFF_MARKER,
  PLAYER_ASSISTANT_HANDOFF_NOTICE,
  PLAYER_ASSISTANT_MIN_HANDOFF_ROUNDS,
  countPlayerAssistantCompletedRounds,
  type PlayerAssistantChatMessage,
  type PlayerAssistantHandoffData,
  type PlayerAssistantHandoffRequest,
  type PlayerAssistantPageContext,
  type SendSupportMessageRequest,
} from '@miniapp/shared';
import { callCsService } from '../../lib/cs-service.js';

const RATE_WINDOW_MS = 60 * 60 * 1000;
const MAX_HANDOFFS_PER_HOUR = 6;
const MAX_CACHE_ENTRIES = 5_000;
const MAX_SUPPORT_BODY_CHARS = 4_000;
const MAX_SINGLE_MSG_CHARS = 420;

const completedHandoffs = new Map<string, number>();
const userHandoffHistory = new Map<string, number[]>();

export function resetPlayerAssistantHandoffStateForTest(): void {
  completedHandoffs.clear();
  userHandoffHistory.clear();
}

export class PlayerAssistantHandoffError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

/** 从客户端幂等 UUID 确定性派生发送给客服服务的 client_msg_id，超时重试绝不重复入库。 */
export function deriveHandoffClientMsgId(handoffId: string): string {
  const hex = createHash('sha256')
    .update(`player-assistant-handoff:${handoffId.toLowerCase()}`)
    .digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function clipText(text: string, maxChars: number): string {
  const clean = text.split(PLAYER_ASSISTANT_HANDOFF_MARKER).join('').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1))}…`;
}

function summarizePageContextForSupport(
  ctx: PlayerAssistantPageContext | undefined
): string | null {
  if (!ctx) return null;
  const pageName =
    ctx.page === 'chat'
      ? '对话页'
      : ctx.page === 'chats'
        ? '对话列表页'
        : ctx.page === 'lobby'
          ? '秘境大厅'
          : ctx.page === 'support'
            ? '人工支持页'
            : '我的页面';
  const parts: string[] = [`来源：${pageName}（${ctx.pathname}）`];
  if (ctx.modelLabel) parts.push(`模型：${ctx.modelLabel}`);
  if (ctx.driveModeLabel) parts.push(`模式：${ctx.driveModeLabel}`);
  if (ctx.wordCountLabel) parts.push(`长度：${ctx.wordCountLabel}`);
  if (ctx.hasCustomInstructions) parts.push('自定义文风：已填');
  if (ctx.enabledCustomStyleCount) parts.push(`自建风格：${ctx.enabledCustomStyleCount}个`);
  return parts.join('｜');
}

function formatTranscriptLines(messages: readonly PlayerAssistantChatMessage[]): string[] {
  return messages.map((msg) => {
    const speaker = msg.role === 'user' ? '玩家' : 'AI助手';
    return `${speaker}：${clipText(msg.content, MAX_SINGLE_MSG_CHARS)}`;
  });
}

/**
 * 组装发送至运营客服平台（ST_cs_platform）的完整转人工背景消息，严格控制在 4000 字上限内。
 * 记录过长时优先保留首条提问与最新若干条对话，确保人工客服一眼看清起因与最新卡点。
 */
export function formatPlayerHandoffSupportBody(input: {
  messages: readonly PlayerAssistantChatMessage[];
  note?: string;
  pageContext?: PlayerAssistantPageContext;
}): string {
  const rounds = countPlayerAssistantCompletedRounds(input.messages);
  const headerLines = ['【AI玩法助手 · 转人工支持】'];
  const ctxSummary = summarizePageContextForSupport(input.pageContext);
  if (ctxSummary) headerLines.push(ctxSummary);
  if (input.note?.trim()) headerLines.push(`玩家补充留言：${input.note.trim()}`);
  headerLines.push(`────────────────`, `与 AI玩法助手对话记录（已完成 ${rounds} 轮）：`);

  const header = `${headerLines.join('\n')}\n`;
  const budget = Math.max(200, MAX_SUPPORT_BODY_CHARS - header.length);
  const lines = formatTranscriptLines(input.messages);
  const full = lines.join('\n');
  if (full.length <= budget) return `${header}${full}`;

  const first = lines[0] ?? '';
  const omittedBanner = '\n…（中间部分对话已省略）…\n';
  const tailBudget = Math.max(80, budget - first.length - omittedBanner.length);
  const tail: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 1; i -= 1) {
    const line = lines[i]!;
    const cost = line.length + (tail.length > 0 ? 1 : 0);
    if (used + cost > tailBudget) break;
    tail.unshift(line);
    used += cost;
  }
  const combined =
    tail.length > 0 ? `${first}${omittedBanner}${tail.join('\n')}` : full.slice(-budget);
  return `${header}${combined}`.slice(0, MAX_SUPPORT_BODY_CHARS);
}

function pruneMapCap<V>(map: Map<string, V>): void {
  if (map.size < MAX_CACHE_ENTRIES) return;
  const oldest = map.keys().next().value;
  if (oldest !== undefined) map.delete(oldest);
}

function checkDuplicateAndRateLimit(userId: string, dedupeKey: string, now: number): boolean {
  const prev = completedHandoffs.get(dedupeKey);
  if (prev !== undefined) {
    if (now - prev <= RATE_WINDOW_MS) return true;
    completedHandoffs.delete(dedupeKey);
  }
  const recent = (userHandoffHistory.get(userId) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length > 0) userHandoffHistory.set(userId, recent);
  else userHandoffHistory.delete(userId);
  if (recent.length >= MAX_HANDOFFS_PER_HOUR) {
    throw new PlayerAssistantHandoffError(
      429,
      'RATE_LIMITED',
      '刚才已经为你转接过人工支持，请直接前往「我的 → 人工支持」留言即可。'
    );
  }
  return false;
}

function recordCompletedHandoff(userId: string, dedupeKey: string, now: number): void {
  pruneMapCap(completedHandoffs);
  completedHandoffs.set(dedupeKey, now);
  const recent = (userHandoffHistory.get(userId) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  recent.push(now);
  pruneMapCap(userHandoffHistory);
  userHandoffHistory.set(userId, recent);
}

/**
 * 游玩AI助手转人工：校验完成 3 轮对话后，直接通过现网 ST_cs_platform 客服通路投递完整聊天记录，
 * 并通过 direct_assign 直达人工运营队列（跳过客服侧二次 AI 分诊）。
 */
export async function handoffPlayerAssistantToSupport(input: {
  userId: string;
  request: PlayerAssistantHandoffRequest;
}): Promise<{ data: PlayerAssistantHandoffData; deduplicated: boolean; rounds: number }> {
  const rounds = countPlayerAssistantCompletedRounds(input.request.messages);
  if (rounds < PLAYER_ASSISTANT_MIN_HANDOFF_ROUNDS) {
    throw new PlayerAssistantHandoffError(
      400,
      'HANDOFF_ROUNDS_INSUFFICIENT',
      `请先和 AI玩法助手交流满 ${PLAYER_ASSISTANT_MIN_HANDOFF_ROUNDS} 轮后再转人工支持`
    );
  }

  const now = Date.now();
  const dedupeKey = `${input.userId}:${input.request.handoff_id.toLowerCase()}`;
  const data: PlayerAssistantHandoffData = {
    transferred: true,
    notice: PLAYER_ASSISTANT_HANDOFF_NOTICE,
    support_path: '/profile/support',
  };

  if (checkDuplicateAndRateLimit(input.userId, dedupeKey, now)) {
    return { data, deduplicated: true, rounds };
  }

  const body = formatPlayerHandoffSupportBody({
    messages: input.request.messages,
    note: input.request.note,
    pageContext: input.request.pageContext,
  });
  const payload: SendSupportMessageRequest = {
    body,
    client_msg_id: deriveHandoffClientMsgId(input.request.handoff_id),
    direct_assign: {
      role: 'ops',
      reason: `【AI玩法助手转人工支持】玩家已完成 ${rounds} 轮自助咨询，请求人工支持跟进`,
    },
  };

  const { status } = await callCsService(
    'POST',
    `/internal/app/users/${input.userId}/messages`,
    payload
  );
  if (status >= 400) {
    throw new PlayerAssistantHandoffError(
      status >= 500 ? 503 : 400,
      'SUPPORT_HANDOFF_FAILED',
      '转接人工支持暂时失败，请稍后重试，或直接前往「我的 → 人工支持」留言。'
    );
  }

  recordCompletedHandoff(input.userId, dedupeKey, now);
  return { data, deduplicated: false, rounds };
}
