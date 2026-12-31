import {
  ADVANCED_STREAMING_STALE_SECONDS,
  STREAMING_STALE_SECONDS,
} from './conversation-history-types.js';
// Public conversation repository facade; generation identity is written by the atomic admission RPC, which also
// derives the display projection from the frozen prompt (the prompt itself is not stored). Display reads never require
// provider snapshots.
import {
  splitEditableReply,
  type CancelConversationTurnRequest,
  type ChangeChatMessageData,
  type ChangeChatMessageRequest,
  type SetMessageLikeData,
} from '@miniapp/shared';
import type { GenerationStatus } from '../../features/generation/types.js';
import { Prisma } from '@prisma/client';
import { callDbFunction, queryRestShapedRows } from '../../lib/db.js';
import { getDomainDb, type DomainDb } from '../../lib/supabase.js';
import {
  ConversationRepositoryError,
  ConversationPersistenceError,
  throwConversationRpcError,
} from './conversation-errors.js';
import { assertMessageNotHidden } from './chat-session-continuations.js';
import * as billing from './conversation-history-billing.js';
import { mapStartedTurn, type StartedHistoryTurnRpc } from './conversation-history-mapping.js';
import { ConversationHistoryReads } from './conversation-history-reads.js';
import type { ConversationHistoryRow, StartedHistoryTurn } from './conversation-history-types.js';
export {
  assembleConversationContext,
  clampLimit,
  latestRevisionRows,
  toChatMessages,
  toChatMessageStatus,
  toOpeningMessage,
  withStoredRequestId,
} from './conversation-history-mapping.js';
export * from './conversation-history-types.js';
export { STREAMING_STALE_SECONDS } from './conversation-history-types.js';
// 轮次直读只给执行流程看状态与结束原因；每轮扣费额、报价快照、结算时间归 billing.usage_charges（数据库重组 6b-1c），
// 展示走读新表的视图。
const TURN_COLUMNS =
  'id,user_id,model,user_input,assistant_reply,character_id,status,created_at,llm_finish_reason,llm_charge_id,session_id,turn_index,revision,postprocess_version,rich_reply_metadata';

export class ConversationHistoryRepository {
  private readonly reads: ConversationHistoryReads;
  constructor(private readonly db: DomainDb = getDomainDb('experience')) {
    this.reads = new ConversationHistoryReads(db);
  }

  async changeMessage(input: {
    userId: string;
    sessionId: string;
    messageId: string;
    body: ChangeChatMessageRequest;
    /** 高级卡回复里的面板是作者自己的内容，按整条原文改，不保护尾部 */
    editsWholeReply?: (characterId: string) => Promise<boolean>;
  }): Promise<ChangeChatMessageData> {
    await assertMessageNotHidden(input.messageId);
    let content = input.body.action === 'edit' ? input.body.content : null;
    if (input.body.action === 'edit' && input.body.role === 'assistant') {
      const { data: current, error: readError } = await this.db
        .from('session_chat_history')
        .select('assistant_reply,character_id')
        .eq('session_id', input.sessionId)
        .eq('user_id', input.userId)
        .eq('id', input.messageId)
        .abortSignal(AbortSignal.timeout(5_000))
        .maybeSingle();
      if (readError) throw new Error('读取原回复失败，请重试');
      if (!current)
        throw new ConversationRepositoryError('message_change_not_allowed', '这条消息暂时无法修改');
      // The RPC rechecks the same version under its session lock, so a concurrent
      // edit/delete can never make us attach panels from a different revision.
      if (!(await input.editsWholeReply?.(current.character_id))) {
        if (splitEditableReply(content!).protectedTail)
          throw new ConversationRepositoryError(
            'message_change_not_allowed',
            '角色回复只能编辑正文'
          );
        content += splitEditableReply(current.assistant_reply ?? '').protectedTail;
      }
      if (content!.length > 65_536)
        throw new ConversationRepositoryError('message_change_not_allowed', '正文过长，请适当缩短');
    }
    const { body } = input;
    const target = Prisma.sql`p_user_id => ${input.userId}::uuid,
      p_session_id => ${input.sessionId}::uuid,
      p_message_id => ${input.messageId}::uuid,
      p_role => ${body.role}::text,
      p_expected_version => ${body.expected_version}::integer,
      p_content => ${content}::text`;
    const { data, error } = await callDbFunction<ChangeChatMessageData>(
      body.action === 'edit' && body.delete_following
        ? Prisma.sql`experience.edit_chat_message_and_trim(${target})`
        : Prisma.sql`experience.change_chat_message(${target}, p_action => ${body.action}::text)`,
      AbortSignal.timeout(5_000)
    );
    if (error) throwConversationRpcError(error, '修改消息失败');
    const result = data;
    if (
      result?.session_id !== input.sessionId ||
      result.message_id !== input.messageId ||
      result.role !== input.body.role ||
      typeof result.content !== 'string' ||
      typeof result.deleted !== 'boolean' ||
      !Number.isInteger(result.edit_version)
    )
      throw new Error('修改消息结果字段不完整');
    return result;
  }

  /** Explicit target state makes retries safe; the RPC owns session/revision authorization. */
  async setMessageLike(input: {
    userId: string;
    sessionId: string;
    messageId: string;
    liked: boolean;
  }): Promise<SetMessageLikeData> {
    const { data, error } = await this.db
      .rpc('set_chat_message_like', {
        p_user_id: input.userId,
        p_session_id: input.sessionId,
        p_message_id: input.messageId,
        p_liked: input.liked,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    if (error) throwConversationRpcError(error, '更新回复点赞失败');
    const result = data as SetMessageLikeData | null;
    if (
      result?.session_id !== input.sessionId ||
      result.message_id !== input.messageId ||
      result.liked !== input.liked
    ) {
      throw new Error('更新回复点赞结果字段不完整');
    }
    return { session_id: result.session_id, message_id: result.message_id, liked: result.liked };
  }

  async startTurn(input: {
    sessionId: string;
    userContent: string;
    model: string;
    staleAfterSeconds?: number;
  }): Promise<StartedHistoryTurn> {
    // 窗口参数（p_max_context_turns 等）不传，沿用函数默认值；具名参数让调用不依赖参数顺序。
    const data = await this.callStartRpc(
      Prisma.sql`experience.start_chat_history_turn_with_current_postprocess(
        p_session_id => ${input.sessionId}::uuid,
        p_user_content => ${input.userContent}::text,
        p_model => ${input.model}::text,
        p_stale_after_seconds => ${input.staleAfterSeconds ?? STREAMING_STALE_SECONDS}::int
      )`,
      '创建对话轮次失败'
    );
    return mapStartedTurn(data, input.userContent);
  }

  async startRegeneration(input: {
    sessionId: string;
    turnIndex?: number;
    model: string;
    staleAfterSeconds?: number;
  }): Promise<StartedHistoryTurn> {
    const data = await this.callStartRpc(
      Prisma.sql`experience.start_chat_history_regeneration_with_current_postprocess(
        p_session_id => ${input.sessionId}::uuid,
        p_turn_index => ${input.turnIndex ?? null}::int,
        p_model => ${input.model}::text,
        p_stale_after_seconds => ${input.staleAfterSeconds ?? STREAMING_STALE_SECONDS}::int
      )`,
      '发起重生成失败'
    );
    const result = data as (StartedHistoryTurnRpc & { user_content?: string }) | null;
    if (typeof result?.user_content !== 'string') {
      throw new Error('发起重生成结果字段不完整');
    }
    return mapStartedTurn(result, result.user_content);
  }

  /** 会话最后一轮当前显示的回复（玩家改过的以改后为准）。 */
  async readLastReply(sessionId: string): Promise<{ turnIndex: number; reply: string } | null> {
    const rows = await queryRestShapedRows<{ turn_index: number; assistant_reply: string | null }>(
      Prisma.sql`select turn_index, assistant_reply from experience.session_chat_history
        where session_id = ${sessionId}::uuid and not (user_deleted and assistant_deleted)
        order by turn_index desc limit 1`,
      AbortSignal.timeout(5_000)
    );
    const row = rows[0];
    return row ? { turnIndex: row.turn_index, reply: row.assistant_reply ?? '' } : null;
  }

  /** 续写开轮后先留住原来的文字；之后收口会用整条回复覆盖它。 */
  async keepReply(historyId: string, reply: string): Promise<void> {
    const rows = await queryRestShapedRows<{ id: string }>(
      Prisma.sql`update experience.chat_history set assistant_reply = ${reply}
        where id = ${historyId}::uuid and status = 'streaming' returning id`,
      AbortSignal.timeout(5_000)
    );
    if (!rows.length) throw new Error('续写的回复已被取消或结束');
  }

  /**
   * 新 Backend 只调用事务内解析正式版本的 RPC；缺 migration 或配置异常必须拒绝开轮。
   * 直连而不走 REST：开轮在每轮的关键路径上，REST 经 Cloudflare，链路劣化时整轮变慢。
   * 函数内的 SQLSTATE（如会话占用 55006）由 callDbFunction 原样带回，映射规则不变。
   */
  private async callStartRpc(
    call: Prisma.Sql,
    fallbackMessage: string
  ): Promise<StartedHistoryTurnRpc> {
    const result = await callDbFunction<StartedHistoryTurnRpc>(call, AbortSignal.timeout(5_000));
    if (result.error) throwConversationRpcError(result.error, fallbackMessage);
    return result.data as StartedHistoryTurnRpc;
  }

  async saveRichReplyMetadata(
    historyId: string,
    metadata: {
      rich_reply_mode: 'full' | 'concise';
      rich_reply_result: 'exact' | 'recovered' | 'failed';
      rich_reply_issues: string[];
      drive_mode?: string;
    }
  ): Promise<void> {
    // drive_mode is the turn's prompt-assembly tier: a real column next to the instruction-slot modes.
    const { drive_mode: driveMode, ...richReply } = metadata;
    const { error } = await this.db
      .from('chat_history')
      .update({ rich_reply_metadata: richReply, drive_mode: driveMode ?? null })
      .eq('id', historyId)
      .eq('status', 'success')
      .abortSignal(AbortSignal.timeout(5_000));
    if (error) throw new Error(`写入富文本协议诊断失败：${error.message}`, { cause: error });
  }

  /**
   * 请求内同步收口：写正文与用户可见终态，调用身份只留在 provider 明细。
   * 计费金额归 recordBillingOutcome，OpenRouter 元数据归专表，避免两个写入方抢同一列。
   */
  async finalizeTurn(input: {
    historyId: string;
    content: string;
    status: GenerationStatus;
    finishReason?: string | null;
    chargeId?: string | null;
  }): Promise<ConversationHistoryRow> {
    let query = this.db
      .from('chat_history')
      .update({
        assistant_reply: input.content || null,
        status: input.status,
        llm_finish_reason: input.finishReason ?? null,
        ...(input.chargeId !== undefined ? { llm_charge_id: input.chargeId } : {}),
      })
      .eq('id', input.historyId)
      .eq('status', 'streaming');
    // Cancellation first claims the reason while keeping the session busy until quota release.
    query = query.is('llm_finish_reason', null);
    const { data, error } = await query
      .select(TURN_COLUMNS)
      .abortSignal(AbortSignal.timeout(5_000))
      .maybeSingle();
    if (error) throw new ConversationPersistenceError(error);
    // Cancellation, stale recovery and completion compete on the same persisted state.
    // A late generator must return the winner instead of replacing its terminal status.
    if (data) return data as ConversationHistoryRow;
    const current = await this.requireTurnById(input.historyId);
    if (
      current.status === 'streaming' &&
      current.llm_finish_reason !== null &&
      input.status !== 'success'
    ) {
      const claimed = await this.db
        .from('chat_history')
        .update({
          assistant_reply: input.content || null,
          status: input.status,
          llm_finish_reason: current.llm_finish_reason,
          ...(input.chargeId !== undefined ? { llm_charge_id: input.chargeId } : {}),
        })
        .eq('id', input.historyId)
        .eq('status', 'streaming')
        .eq('llm_finish_reason', current.llm_finish_reason)
        .select(TURN_COLUMNS)
        .abortSignal(AbortSignal.timeout(5_000))
        .maybeSingle();
      if (claimed.error) throw new ConversationPersistenceError(claimed.error);
      if (claimed.data) return claimed.data as ConversationHistoryRow;
      return this.requireTurnById(input.historyId);
    }
    return current;
  }

  async registerChargeId(historyId: string, chargeId: string): Promise<void> {
    const { data, error } = await this.db
      .from('chat_history')
      .update({ llm_charge_id: chargeId })
      .eq('id', historyId)
      .eq('status', 'streaming')
      .is('llm_finish_reason', null)
      .select('id')
      .abortSignal(AbortSignal.timeout(5_000))
      .maybeSingle();
    if (error) throw new Error(`保存生成额度身份失败：${error.message}`, { cause: error });
    if (!data) throw new Error('回复已被取消或结束');
  }

  async requireTurnById(historyId: string): Promise<ConversationHistoryRow> {
    const { data, error } = await this.db
      .from('chat_history')
      .select(TURN_COLUMNS)
      .eq('id', historyId)
      .abortSignal(AbortSignal.timeout(5_000))
      .single();
    if (error) throw new Error(`读取对话终态失败：${error.message}`, { cause: error });
    return data as ConversationHistoryRow;
  }

  /** Cancellation polling must not fetch/detoast the full prompt or reply every second. */
  async requireTurnState(
    historyId: string
  ): Promise<Pick<ConversationHistoryRow, 'status' | 'llm_finish_reason'>> {
    const { data, error } = await this.db
      .from('chat_history')
      .select('status,llm_finish_reason')
      .eq('id', historyId)
      .abortSignal(AbortSignal.timeout(5_000))
      .single();
    if (error) throw new Error(`读取对话状态失败：${error.message}`, { cause: error });
    return data;
  }

  async cancelTurn(
    sessionId: string,
    historyId: string,
    reason?: CancelConversationTurnRequest['reason']
  ): Promise<ConversationHistoryRow | null> {
    // The persisted request policy decides manual stop versus a proven system
    // deadline. Optional client intent cannot itself waive a valid charge.
    const { error } = await this.db
      .rpc('cancel_chat_generation', {
        p_session_id: sessionId,
        p_history_id: historyId,
        p_reason: reason ?? null,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    if (error) throw new Error(`取消对话回复失败：${error.message}`, { cause: error });
    // Return the settled row: wait (bounded, works across replicas) for the execution owner
    // to finish; a dead owner is recovered by the stale guard.
    const deadline = Date.now() + 8_000;
    while (true) {
      const row = await this.findCurrentTurnById(sessionId, historyId);
      if (!row || row.status !== 'streaming' || Date.now() >= deadline) return row;
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
    }
  }

  /**
   * Web 游客额度：轮 = 收到回复（或正在生成）的不同 (会话, 轮次)，上游失败的不算，游客不因故障少一轮；
   * 生成 = 全部行数（含重新生成与失败重试），给失败重试也封顶。开场白不落库，不占轮。
   * 游客最多十几行，走 (user_id, created_at) 索引。
   */
  async countUserTurns(userId: string): Promise<{ turns: number; generations: number }> {
    const rows = await queryRestShapedRows<{
      turns: number | string;
      generations: number | string;
    }>(
      Prisma.sql`select count(distinct (session_id, turn_index)) filter (
            where status in ('success', 'stream_interrupted', 'streaming'))::int as turns,
          count(*)::int as generations
        from experience.chat_history where user_id = ${userId}::uuid`,
      AbortSignal.timeout(5_000)
    );
    return { turns: Number(rows[0]?.turns ?? 0), generations: Number(rows[0]?.generations ?? 0) };
  }

  async recoverStaleStreaming(sessionId: string): Promise<void> {
    const before = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
    // 每轮对话准备阶段都要查，几乎总是空：查询走直连（见 lib/db.ts），命中后的认领与收尾照旧。
    const candidates = await queryRestShapedRows<{ id: string }>(
      Prisma.sql`select h.id from experience.chat_history h
        where h.session_id = ${sessionId}::uuid and h.status = 'streaming'
          and h.created_at < ${before(STREAMING_STALE_SECONDS)}::timestamptz
          and (h.created_at < ${before(ADVANCED_STREAMING_STALE_SECONDS)}::timestamptz
            or not exists (select 1 from app_core.advanced_card_drafts d
              where d.character_id = h.character_id))`,
      AbortSignal.timeout(5_000)
    ).catch((error: unknown) => {
      throw new Error(`读取超时对话回复失败：${(error as Error).message}`, { cause: error });
    });
    for (const candidate of candidates) {
      // Claim the stale row first; the live worker's deadline precedes this recovery.
      const claim = await this.db
        .from('chat_history')
        .update({ llm_finish_reason: 'timeout' })
        .eq('id', candidate.id)
        .eq('status', 'streaming')
        .is('llm_finish_reason', null)
        .abortSignal(AbortSignal.timeout(5_000));
      if (claim.error) throw new Error(`标记超时对话失败：${claim.error.message}`);
      const current = await this.requireTurnById(candidate.id);
      if (current.status !== 'streaming') continue;
      await this.finalizeTurn({
        historyId: current.id,
        content: current.assistant_reply ?? '',
        status: 'stream_interrupted',
        finishReason: current.llm_finish_reason ?? 'timeout',
      });
    }
  }

  recordBillingOutcome(
    ...args: Parameters<typeof billing.recordBillingOutcome> extends [DomainDb, ...infer Rest]
      ? Rest
      : never
  ) {
    return billing.recordBillingOutcome(this.db, ...args);
  }

  saveBillingSnapshot(
    ...args: Parameters<typeof billing.saveBillingSnapshot> extends [DomainDb, ...infer Rest]
      ? Rest
      : never
  ) {
    return billing.saveBillingSnapshot(this.db, ...args);
  }

  listRowsPendingBilling(
    ...args: Parameters<typeof billing.listRowsPendingBilling> extends [DomainDb, ...infer Rest]
      ? Rest
      : never
  ) {
    return billing.listRowsPendingBilling(this.db, ...args);
  }

  listRowsMissingProviderIdentity(
    ...args: Parameters<typeof billing.listRowsMissingProviderIdentity> extends [
      DomainDb,
      ...infer Rest,
    ]
      ? Rest
      : never
  ) {
    return billing.listRowsMissingProviderIdentity(this.db, ...args);
  }

  listStaleStreaming(
    ...args: Parameters<typeof billing.listStaleStreaming> extends [DomainDb, ...infer Rest]
      ? Rest
      : never
  ) {
    return billing.listStaleStreaming(this.db, ...args);
  }

  getContextBeforeTurn(...args: Parameters<ConversationHistoryReads['getContextBeforeTurn']>) {
    return this.reads.getContextBeforeTurn(...args);
  }

  findCurrentTurnById(...args: Parameters<ConversationHistoryReads['findCurrentTurnById']>) {
    return this.reads.findCurrentTurnById(...args);
  }

  listReplyVersions(...args: Parameters<ConversationHistoryReads['listReplyVersions']>) {
    return this.reads.listReplyVersions(...args);
  }

  countGeneratedRounds(...args: Parameters<ConversationHistoryReads['countGeneratedRounds']>) {
    return this.reads.countGeneratedRounds(...args);
  }

  listMessages(...args: Parameters<ConversationHistoryReads['listMessages']>) {
    return this.reads.listMessages(...args);
  }
}
