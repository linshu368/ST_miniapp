import type { ChatMessage } from '@miniapp/shared';
import { Prisma } from '@prisma/client';
import { queryRestShapedRows, toDbFunctionError } from '../../lib/db.js';
import type { DomainDb } from '../../lib/supabase.js';
import {
  assembleConversationContext,
  clampLimit,
  readWindowStart,
  toChatMessages,
  toOpeningMessage,
} from './conversation-history-mapping.js';
import type { ConversationContext, ConversationHistoryRow } from './conversation-history-types.js';
import { readConversationPage } from './conversation-page-retry.js';

const MESSAGE_DISPLAY_COLUMNS =
  'id,user_id,model,user_input,assistant_reply,character_id,status,deduction_rate,created_at,llm_finish_reason,llm_charge_id,session_id,turn_index,revision,postprocess_version,first_token_preview,is_inherited,liked,user_deleted,assistant_deleted,user_edit_version,assistant_edit_version,display_request_id,display_opening_message';

const REFILL_TURNS = 25;
const MAX_PAGE_READS = 4;

/** 第 n 个没整轮删掉的在第几行；不够 n 个是 -1 */
function nthKeptTurn(rows: ConversationHistoryRow[], count: number): number {
  let kept = 0;
  return rows.findIndex((row) => {
    if (!(row.user_deleted && row.assistant_deleted)) kept += 1;
    return kept === count;
  });
}

export class ConversationHistoryReads {
  constructor(private readonly db: DomainDb) {}
  /**
   * 返回 current turn 之前、窗口起点之后的当前版本上下文。
   * 开场白取 turn 1 的展示投影，不随泄洪丢掉。
   * listMessages 不加这个过滤。
   *
   * knownWindowStartTurn：开轮 RPC 刚返回的窗口起点。调用方有就传，省掉一次 chat_sessions 读；
   * 没有（如生图按已存在的轮次组上下文）时仍回读会话。
   */
  async getContextBeforeTurn(
    sessionId: string,
    turnIndex: number,
    knownWindowStartTurn?: number
  ): Promise<ConversationContext> {
    const windowStartTurn =
      knownWindowStartTurn === undefined
        ? await this.readWindowStartTurn(sessionId)
        : readWindowStart(knownWindowStartTurn);

    // 已泄洪时窗口不含 turn 1，但开场白仍要保留 turn 1 的值，所以一条查询同时取回两者。
    // 直连而不走 REST：每轮组上下文都要读，REST 经 Cloudflare，链路劣化时会拖慢整轮准备。
    const range =
      windowStartTurn <= 1
        ? Prisma.sql`turn_index >= ${windowStartTurn}::int and turn_index < ${turnIndex}::int`
        : Prisma.sql`(turn_index = 1
            or (turn_index >= ${windowStartTurn}::int and turn_index < ${turnIndex}::int))`;
    let data: ConversationHistoryRow[];
    try {
      data = await queryRestShapedRows<ConversationHistoryRow>(
        Prisma.sql`select turn_index, user_input, assistant_reply, display_opening_message, status
          from experience.session_chat_display
          where session_id = ${sessionId}::uuid and ${range}`,
        AbortSignal.timeout(5_000)
      );
    } catch (error) {
      throw new Error(`读取会话上下文失败：${toDbFunctionError(error).message}`, { cause: error });
    }

    // to_jsonb 外层查询不保证沿用子查询的顺序，排序放在这里。
    const rows = data.sort((a, b) => a.turn_index - b.turn_index);
    if (windowStartTurn <= 1) {
      return assembleConversationContext({ windowStartTurn, windowRows: rows });
    }

    return assembleConversationContext({
      windowStartTurn,
      windowRows: rows.filter((row) => row.turn_index >= windowStartTurn),
      openingMessage: rows.find((row) => row.turn_index === 1)?.display_opening_message,
    });
  }

  private async readWindowStartTurn(sessionId: string): Promise<number> {
    const { data, error } = await this.db
      .from('chat_sessions')
      .select('context_window_start_turn')
      .eq('id', sessionId)
      .abortSignal(AbortSignal.timeout(5_000))
      .maybeSingle();
    if (error) throw new Error(`读取上下文窗口起点失败：${error.message}`, { cause: error });
    return readWindowStart(
      (data as { context_window_start_turn?: unknown } | null)?.context_window_start_turn
    );
  }

  /**
   * 按 id 取一轮，并确认它属于该会话。语音生成要拿这条回复的正文。
   *
   * 走 session_chat_display 的当前版本语义：只有当前版本的回复才在页面上，
   * 被重生成顶掉的旧版本用户已经看不到了，不该还能为它生成语音。
   */
  async findCurrentTurnById(
    sessionId: string,
    historyId: string
  ): Promise<ConversationHistoryRow | null> {
    const { data, error } = await this.db
      .from('session_chat_display')
      .select(MESSAGE_DISPLAY_COLUMNS)
      .eq('is_inherited', false)
      .eq('id', historyId)
      .eq('session_id', sessionId)
      .abortSignal(AbortSignal.timeout(5_000))
      .maybeSingle();

    if (error) throw new Error(`查询对话轮次失败：${error.message}`, { cause: error });
    return data as unknown as ConversationHistoryRow | null;
  }

  /**
   * 同一轮的各版回复原文。旧版玩家改过的，原文和改后的都在；当前这条改过的只给原文，改后的页面上就有。
   */
  async listReplyVersions(input: {
    userId: string;
    sessionId: string;
    messageId: string;
  }): Promise<string[]> {
    const rows = await queryRestShapedRows<{
      revision: number;
      reply: string | null;
      edited: string | null;
    }>(
      Prisma.sql`select h.revision, h.assistant_reply as reply,
          case when h.id <> shown.id and not o.deleted then o.content end as edited
        from experience.chat_history shown
        join experience.chat_sessions s on s.id = shown.session_id and s.deleted_at is null
        join experience.chat_history h
          on h.session_id = shown.session_id and h.turn_index = shown.turn_index
        left join experience.chat_message_overrides o
          on o.session_id = h.session_id and o.message_id = h.id and o.role = 'assistant'
        where shown.id = ${input.messageId}::uuid and shown.session_id = ${input.sessionId}::uuid
          and s.user_id = ${input.userId}::uuid and h.status <> 'streaming'`,
      AbortSignal.timeout(5_000)
    );
    const written = rows
      .sort((a, b) => a.revision - b.revision)
      .flatMap(({ reply, edited }) => [reply, edited]);
    return [...new Set(written.filter((text): text is string => Boolean(text?.trim())))];
  }

  /** 试聊轮数上限用：本段已生成的全部不同轮数（含已删除，不含重写增量），防止删老留新无限续聊。 */
  async countGeneratedRounds(sessionId: string, signal: AbortSignal): Promise<number> {
    try {
      const rows = await queryRestShapedRows<{ rounds: number }>(
        Prisma.sql`select count(distinct turn_index)::int as rounds from experience.chat_history
          where session_id = ${sessionId}::uuid and turn_index is not null`,
        signal
      );
      return rows[0]?.rounds ?? 0;
    } catch (error) {
      throw new Error(`查询试聊轮数失败：${toDbFunctionError(error).message}`, { cause: error });
    }
  }

  async listMessages(
    sessionId: string,
    openingMessage: string | Promise<string>,
    options: { userId: string; limit?: number; beforeTurnIndex?: number; signal?: AbortSignal }
  ): Promise<{
    messages: ChatMessage[];
    hasMore: boolean;
    diagnostics: { attempts: number; elapsedMs: number };
  }> {
    const turnLimit = Math.max(Math.ceil(clampLimit(options.limit, 50, 200) / 2), 1);
    const rows: ConversationHistoryRow[] = [];
    let attempts = 0;
    let elapsedMs = 0;
    let oldest = options.beforeTurnIndex;
    let exhausted = false;
    let end = -1;
    // 整轮删掉的不占名额，否则一次删掉一串之后，打开对话会看不到前面还在的内容，甚至整页空白。
    // 删掉的轮次照样带回去：前端靠连续的编号判断中间有没有漏页。
    for (let reads = 0; end < 0 && !exhausted && reads < MAX_PAGE_READS; reads += 1) {
      const limit = reads ? REFILL_TURNS : turnLimit;
      const read = await this.readPage(sessionId, options, limit, oldest);
      rows.push(...read.rows);
      attempts += read.attempts;
      elapsedMs += read.elapsedMs;
      oldest = rows.at(-1)?.turn_index;
      exhausted = read.rows.length <= limit;
      end = nthKeptTurn(rows, turnLimit);
    }
    const page = (end < 0 ? rows : rows.slice(0, end + 1)).reverse();
    const hasMore = !exhausted || page.length < rows.length;
    const persistedOpening = page[0]?.display_opening_message ?? null;
    const messages = page.flatMap(toChatMessages);
    const opening = persistedOpening ?? (!hasMore ? await openingMessage : '');
    if (!hasMore && opening.trim()) {
      messages.unshift(toOpeningMessage(sessionId, opening));
    }
    return {
      messages,
      hasMore,
      diagnostics: { attempts, elapsedMs },
    };
  }

  /** 从新到旧，最多多带一轮，用来判断前面还有没有 */
  private async readPage(
    sessionId: string,
    { userId, signal: external }: { userId: string; signal?: AbortSignal },
    turnLimit: number,
    beforeTurnIndex: number | undefined
  ): Promise<{ rows: ConversationHistoryRow[]; attempts: number; elapsedMs: number }> {
    // 详情页每轮收口与向上翻页都在关键热路径上：直连 Postgres 调用函数，避免 supabase-js REST 经过 Cloudflare 引入抖动。
    const result = await readConversationPage<ConversationHistoryRow[]>(async (signal) => {
      try {
        const rows = await queryRestShapedRows<ConversationHistoryRow>(
          Prisma.sql`select * from experience.list_chat_message_page(
              p_user_id => ${userId}::uuid,
              p_session_id => ${sessionId}::uuid,
              p_before_turn_index => ${beforeTurnIndex ?? null}::int,
              p_turn_limit => ${turnLimit}::int
            )`,
          signal
        );
        return { data: rows, error: null };
      } catch (cause) {
        const mapped = toDbFunctionError(cause);
        return {
          data: null,
          error: {
            message: mapped.message,
            ...(mapped.code ? { code: mapped.code } : {}),
            ...(mapped.details ? { details: mapped.details } : {}),
          },
        };
      }
    }, external);
    const rows = result.data;
    if (!Array.isArray(rows) || rows.length > turnLimit + 1) {
      throw new Error('Invalid conversation page result');
    }
    if (
      rows.some(
        (row) => row.session_id !== sessionId || !row.id || !Number.isInteger(row.turn_index)
      )
    ) {
      throw new Error('Invalid conversation page identity');
    }
    // Keep the transport's serialization order out of the cursor contract.
    rows.sort((left, right) => right.turn_index - left.turn_index);
    if (new Set(rows.map((row) => row.turn_index)).size !== rows.length) {
      throw new Error('Duplicate conversation page turn');
    }
    return { rows, attempts: result.attempts, elapsedMs: result.elapsedMs };
  }
}
