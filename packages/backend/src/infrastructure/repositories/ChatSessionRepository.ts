import { observation } from '../../platform/observability/runtime.js';
import { bindBusinessContext } from '../../platform/observability/context.js';
// 自研引擎对话会话仓库（M1）。
//
// 方案：docs/ST_remove-MVP实施方案.md §5.1 / §5.2 / §5.7。
// 支持同一用户 × 同一角色多会话（总方案决策 9）；删除是软删（本轮决策 4）。
//
// 所有读写都带 user_id 过滤：ownership 校验落在仓库层，M3b 不需要先查一次再判归属。

import type { ChatMessage, ChatSession, ConversationQuickFilter } from '@miniapp/shared';
import { grantCreatorCharacterAccess } from '../../features/creator/access.js';
import { isContinuationCard } from '../../features/continuations/queries.js';
import {
  assertMessageNotHidden,
  CONTINUATION_FORK,
  forkContinuationCard,
  markContinuationForks,
  NOT_SEED,
} from './chat-session-continuations.js';
import { Prisma } from '@prisma/client';
import { callDbFunction, queryRestShapedRows, toDbFunctionError } from '../../lib/db.js';
import { getDomainDb } from '../../lib/supabase.js';
import { clampLimit, toOpeningMessage } from './ConversationHistoryRepository.js';
import { ConversationRepositoryError, throwConversationRpcError } from './conversation-errors.js';
import { toFolderError } from './ChatFolderRepository.js';

const MAX_TITLE_LENGTH = 60;
const DEFAULT_SESSION_TITLE = '新的对话';
const IDLE_DAYS = 30;

/** PostgREST 的 like 里 `*` 也是通配符；`%_\` 用反斜杠转义，`*` 直接去掉。 */
function likePattern(query: string): string {
  return `%${query.replace(/\*/g, '').replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/** PostgREST 把「列不存在」透传成 Postgres 的 42703 */
function isMissingPinnedColumn(error: { code?: string | null; message?: string }): boolean {
  return error.code === '42703' || Boolean(error.message?.includes('pinned_at'));
}

export interface ChatSessionRow {
  id: string;
  user_id: string;
  character_id: string;
  character_version_id?: string | null;
  title: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  message_count: number;
  pinned_at: string | null;
  /** 20261113 迁移前不存在 */
  folder_id?: string | null;
  context_window_start_turn: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  branch_source_session_id?: string | null;
  branch_source_turn_index?: number | null;
  branch_source_message_id?: string | null;
  branch_inherited_turns?: number;
  branch_request_id?: string | null;
  /** 角色卡试聊会话（20261210 迁移）；普通对话入口、列表一律排除 */
  creator_test?: boolean;
  /** 读取时算出：这段会话是接手续章得来的（分支来源是种子会话） */
  continuation_fork?: boolean;
}

export interface ListSessionsOptions {
  characterId?: string;
  limit?: number;
  offset?: number;
  /** 分组 id，或 'none' 只看未分组 */
  folder?: string;
  /** 按对话名搜索；有搜索时不限分组 */
  query?: string;
  quick?: ConversationQuickFilter;
}

export class ChatSessionRepository {
  private readonly db = getDomainDb('experience');
  /** 会话要回显角色卡的开场白；characters 属 app_core，指向根实体是归属地图允许的例外。 */
  private readonly appCoreDb = getDomainDb('app_core');

  /**
   * 078 是否已在目标库执行。迁移不随部署自动执行，后端先上、迁移后跑的窗口里
   * PostgREST 会对不存在的列直接报错。会话列表是「历史聊天」页与角色内「对话记录」
   * 抽屉的唯一数据源，为一个排序字段让它整个 500 不划算，所以读路径探到缺列就降级。
   * 写路径不降级：置顶写失败只影响新功能本身，而且能让「迁移没跑」暴露出来。
   */
  private pinnedColumnMissing = false;

  /** A branch reuses frozen history references; it must never create generation or billing rows. */
  async forkSession(input: {
    userId: string;
    sourceSessionId: string;
    messageId: string;
    requestId: string;
  }): Promise<ChatSessionRow> {
    await assertMessageNotHidden(input.messageId);
    // Inherited range and memory copy are decided inside the RPC from the source's
    // memory coverage, so the caller passes no window parameters.
    const { data, error } = await this.db
      .rpc('fork_chat_session', {
        p_user_id: input.userId,
        p_source_session_id: input.sourceSessionId,
        p_message_id: input.messageId,
        p_request_id: input.requestId,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    if (error) throwConversationRpcError(error, '创建对话分支失败');
    const row = data as ChatSessionRow | null;
    if (
      !row?.id ||
      row.user_id !== input.userId ||
      !row.character_id ||
      row.branch_request_id !== input.requestId ||
      !Number.isInteger(row.branch_inherited_turns) ||
      (row.branch_inherited_turns ?? 0) < 1
    ) {
      throw new Error('创建对话分支结果字段不完整');
    }
    return row;
  }

  /**
   * 建会话不写 chat_history：只有用户主动发起的对话才进入历史表。
   * 开场白在 API 中仍作为虚拟 turn 0 返回，首轮生成时保存进 chat_history.history。
   *
   * 已有空会话就复用它。进角色卡就会建会话，而列表按 message_count > 0 过滤，
   * 一句话没发就退出的那些用户看不见也就删不掉——不复用的话，每进出一次角色卡
   * 表里就多一行死行，且永远不会被回收。复用之后同一用户 × 同一角色最多留一行空的。
   * 对调用方而言空会话与新会话不可区分（都只有虚拟开场白），换回去没有可观测差异。
   */
  async createSession(
    userId: string,
    characterId: string
  ): Promise<{ session: ChatSessionRow; messages: ChatMessage[] }> {
    // 授权对续章是空操作，和判断续章并行，不给普通卡多加一轮等待。
    const [continuation] = await Promise.all([
      isContinuationCard(characterId),
      grantCreatorCharacterAccess(userId, characterId),
    ]);
    // 续章上的「新对话」就是重新接手：新开一段从公开的几轮接着聊（消息由调用方按会话读取）。
    if (continuation)
      return { session: await forkContinuationCard(userId, characterId), messages: [] };
    // 授权通过后，角色运行时与空会话复用查询互不依赖，并行执行压缩建会话尾延迟。
    const [character, emptySession] = await Promise.all([
      this.getCharacter(characterId, userId),
      this.findEmptySession(userId, characterId),
    ]);
    const session = emptySession ?? (await this.insertSession(userId, characterId, character.name));

    return {
      session,
      messages: character.firstMes
        ? [toOpeningMessage(session.id, character.firstMes, session.created_at)]
        : [],
    };
  }

  private async findEmptySession(
    userId: string,
    characterId: string
  ): Promise<ChatSessionRow | null> {
    try {
      const rows = await queryRestShapedRows<ChatSessionRow>(
        Prisma.sql`
          select * from experience.chat_sessions
          where user_id = ${userId}::uuid
            and character_id = ${characterId}::uuid
            and creator_test = false
            and deleted_at is null
            and message_count = 0
            and ${NOT_SEED}
          order by created_at desc
          limit 1
        `,
        AbortSignal.timeout(5_000)
      );
      return rows[0] ?? null;
    } catch (cause) {
      throw new Error(`查询空会话失败：${toDbFunctionError(cause).message}`, { cause });
    }
  }

  private async insertSession(
    userId: string,
    characterId: string,
    characterName: string
  ): Promise<ChatSessionRow> {
    const title = titleFromCharacterName(characterName);
    try {
      const rows = await queryRestShapedRows<ChatSessionRow>(
        Prisma.sql`
          insert into experience.chat_sessions (user_id, character_id, title)
          values (${userId}::uuid, ${characterId}::uuid, ${title})
          returning *
        `,
        AbortSignal.timeout(5_000)
      );
      if (!rows[0]) throw new Error('创建会话未返回行');
      return rows[0];
    } catch (cause) {
      throw new Error(`创建会话失败：${toDbFunctionError(cause).message}`, { cause });
    }
  }

  /**
   * 侧边栏会话列表：直读 DB，替代 ST 的 recent 反代（总方案决策 11）。
   *
   * 过滤掉 message_count = 0：进角色卡就会建会话，一句话没发的那些不算历史，
   * 露出来只会让列表堆满「新的对话 / 0 条」。会话本身还在，发出第一句后自动归位。
   * total 也走同一条 where，否则分页总数会把这些隐藏会话算进去。
   */
  async listSessions(
    userId: string,
    options: ListSessionsOptions = {}
  ): Promise<{ sessions: ChatSessionRow[]; total: number }> {
    const limit = clampLimit(options.limit, 20, 100);
    const offset = Math.max(options.offset ?? 0, 0);

    const conditions: Prisma.Sql[] = [
      Prisma.sql`user_id = ${userId}::uuid`,
      Prisma.sql`creator_test = false`,
      Prisma.sql`deleted_at is null`,
      Prisma.sql`message_count > 0`,
      NOT_SEED,
    ];
    if (options.characterId) {
      conditions.push(Prisma.sql`character_id = ${options.characterId}::uuid`);
    }
    if (options.query) {
      conditions.push(Prisma.sql`title ilike ${likePattern(options.query)} escape '\\'`);
    } else if (options.folder === 'none') {
      conditions.push(Prisma.sql`folder_id is null`);
    } else if (options.folder) {
      conditions.push(Prisma.sql`folder_id = ${options.folder}::uuid`);
    }
    if (options.quick === 'short') {
      conditions.push(Prisma.sql`message_count <= 2`);
    } else if (options.quick === 'idle') {
      const cutoff = new Date(Date.now() - IDLE_DAYS * 86_400_000).toISOString();
      conditions.push(Prisma.sql`last_message_at < ${cutoff}::timestamptz`);
    }
    const whereClause = Prisma.join(conditions, ' and ');

    const run = async (withPinned: boolean) => {
      const orderClause = withPinned
        ? Prisma.sql`order by pinned_at desc nulls last, last_message_at desc nulls last, created_at desc`
        : Prisma.sql`order by last_message_at desc nulls last, created_at desc`;
      return queryRestShapedRows<ChatSessionRow & { _total_count?: number }>(
        Prisma.sql`
          select *, ${CONTINUATION_FORK}, count(*) over()::int as _total_count
          from experience.chat_sessions
          where ${whereClause}
          ${orderClause}
          limit ${limit} offset ${offset}
        `,
        AbortSignal.timeout(5_000)
      );
    };

    let rows: Array<ChatSessionRow & { _total_count?: number }>;
    try {
      rows = await run(!this.pinnedColumnMissing);
    } catch (cause) {
      const dbError = toDbFunctionError(cause);
      if (!this.pinnedColumnMissing && isMissingPinnedColumn(dbError)) {
        this.pinnedColumnMissing = true;
        observation.emit(
          'conversation.pinned_column_missing',
          'conversation.config',
          { outcome: 'degraded', outcome_known: false },
          'warn'
        );
        rows = await run(false);
      } else {
        throw new Error(`查询会话列表失败：${dbError.message}`, { cause });
      }
    }

    let total = rows[0]?._total_count ?? 0;
    // offset 越界导致返回空页时，仅在 offset > 0 补一次轻量 count，保持与旧 count: 'exact' 完全一致。
    if (rows.length === 0 && offset > 0) {
      const countRows = await queryRestShapedRows<{ total: number }>(
        Prisma.sql`select count(*)::int as total from experience.chat_sessions where ${whereClause}`,
        AbortSignal.timeout(5_000)
      );
      total = countRows[0]?.total ?? 0;
    }
    const sessions = rows.map(({ _total_count: _ignored, ...row }) => row as ChatSessionRow);
    return { sessions, total };
  }

  /**
   * 带 ownership 校验：他人会话与已软删会话一律当作不存在。
   * 直连读取：每轮对话开头都要读，REST 经 Cloudflare，链路劣化时会拖慢整轮准备。
   * 原来没有超时，补上与其他准备期读取一致的 5s。
   */
  async getSession(sessionId: string, userId: string): Promise<ChatSessionRow | null> {
    let session: ChatSessionRow | null;
    try {
      const rows = await queryRestShapedRows<ChatSessionRow>(
        Prisma.sql`select *, ${CONTINUATION_FORK} from experience.chat_sessions
          where id = ${sessionId}::uuid and user_id = ${userId}::uuid and deleted_at is null
            and ${NOT_SEED}`,
        AbortSignal.timeout(5_000)
      );
      session = rows[0] ?? null;
    } catch (error) {
      throw new Error(`查询会话失败：${toDbFunctionError(error).message}`, { cause: error });
    }
    if (session)
      bindBusinessContext({ session_id: session.id, character_id: session.character_id });
    return session;
  }

  async requireSession(sessionId: string, userId: string): Promise<ChatSessionRow> {
    const session = await this.getSession(sessionId, userId);
    if (!session) {
      throw new ConversationRepositoryError('session_not_found', `会话不存在：${sessionId}`);
    }
    return session;
  }

  /**
   * 重命名与置顶合到一次写入：两者都是「改会话属性」，分成两个方法会让同时改动的
   * 请求跑两趟 UPDATE，也让 updated_at 出现两次跳变。
   * patch 里没出现的键一律不动——title 的 null 是「恢复为当前角色名」，不能兼任「不改」。
   */
  async updateSession(
    sessionId: string,
    userId: string,
    patch: { title?: string | null; pinned?: boolean; folderId?: string | null }
  ): Promise<ChatSessionRow> {
    const changes: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if ('title' in patch) {
      const normalized = normalizeTitle(patch.title ?? null);
      const session = await this.requireSession(sessionId, userId);
      changes.title =
        normalized ??
        titleFromCharacterName(
          (await this.getCharacter(session.character_id, session.user_id, session.id)).name
        );
    }
    if (patch.pinned !== undefined) {
      changes.pinned_at = patch.pinned ? new Date().toISOString() : null;
    }
    if (patch.folderId !== undefined) {
      changes.folder_id = patch.folderId;
    }

    const { data, error } = await this.db
      .from('chat_sessions')
      .update(changes)
      .eq('id', sessionId)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .select('*')
      .maybeSingle();

    // 分组不存在/不属于本人由复合 FK 拦下（23503），翻成 folder_not_found。
    if (error)
      throw patch.folderId
        ? toFolderError(error, '更新会话失败')
        : new Error(`更新会话失败：${error.message}`, { cause: error });
    if (!data) {
      throw new ConversationRepositoryError('session_not_found', `会话不存在：${sessionId}`);
    }
    return (await markContinuationForks([data as ChatSessionRow]))[0]!;
  }

  /** 软删（本轮决策 4）：不再出现在列表，chat_history 的关联行仍可查 */
  async softDelete(sessionId: string, userId: string): Promise<void> {
    const now = new Date().toISOString();
    const { data, error } = await this.db
      .from('chat_sessions')
      .update({ deleted_at: now, updated_at: now })
      .eq('id', sessionId)
      .eq('user_id', userId)
      .is('deleted_at', null)
      .select('id')
      .maybeSingle();

    if (error) throw new Error(`删除会话失败：${error.message}`, { cause: error });
    if (!data) {
      throw new ConversationRepositoryError('session_not_found', `会话不存在：${sessionId}`);
    }
  }

  async getCharacterFirstMes(
    characterId: string,
    userId: string,
    sessionId?: string
  ): Promise<string> {
    return (await this.getCharacter(characterId, userId, sessionId)).firstMes;
  }

  private async getCharacter(
    characterId: string,
    userId: string,
    sessionId?: string
  ): Promise<{ name: string; firstMes: string }> {
    const call = sessionId
      ? Prisma.sql`app_core.read_session_character_runtime(
          p_character_id => ${characterId}::uuid,
          p_user_id => ${userId}::uuid,
          p_session_id => ${sessionId}::uuid,
          p_opening_only => true
        )`
      : Prisma.sql`app_core.read_character_runtime(
          p_character_id => ${characterId}::uuid,
          p_user_id => ${userId}::uuid,
          p_opening_only => true
        )`;
    const { data, error } = await callDbFunction<{ name: string | null; first_mes: string | null }>(
      call,
      AbortSignal.timeout(5_000)
    );
    if (error) throw error;
    if (!data) throw new ConversationRepositoryError('character_not_found', '角色已不可用');
    return { name: (data.name ?? '').trim(), firstMes: (data.first_mes ?? '').trim() };
  }
}

export function toChatSession(row: ChatSessionRow): ChatSession {
  return {
    id: row.id,
    character_id: row.character_id,
    character_version_id: row.character_version_id ?? null,
    title: row.title,
    last_message_at: row.last_message_at,
    last_message_preview: row.last_message_preview,
    message_count: row.message_count,
    // 迁移 078 未执行时行里没有这一列，契约仍要给出 null 而不是 undefined
    pinned_at: row.pinned_at ?? null,
    folder_id: row.folder_id ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ...(row.creator_test ? { creator_test: true } : {}),
    ...(!row.continuation_fork &&
    row.branch_source_turn_index != null &&
    (row.branch_inherited_turns ?? 0) > 0
      ? {
          branch: {
            source_session_id: row.branch_source_session_id ?? null,
            source_turn_index: row.branch_source_turn_index,
            inherited_turns: row.branch_inherited_turns!,
          },
        }
      : {}),
  };
}

function titleFromCharacterName(name: string): string {
  return normalizeTitle(name) ?? DEFAULT_SESSION_TITLE;
}

function normalizeTitle(title: string | null): string | null {
  if (title === null) return null;
  const trimmed = title.trim();
  return trimmed ? trimmed.slice(0, MAX_TITLE_LENGTH) : null;
}
