/**
 * 续章的写入（发布、接手、撤回/重新公开、改资料）与分享条件、详情读取。
 * 写入都在数据库函数的一个事务里完成（见 migration 20261222_continuations_*），后端只组参数、翻错误。
 */
import { Prisma } from '@prisma/client';
import {
  CONTINUATION_MIN_STORY_TURNS,
  CONTINUATION_RESHARE_OWN_TURNS,
  CONTINUATION_BADGE_TAP_LIMIT,
  CONTINUATION_BADGE_MARK_KEY,
  type ContinuationExposedTurns,
  type ContinuationStatus,
  type ConversationContinuationShare,
} from '@miniapp/shared';
import { callDbFunction, queryRestShapedRows, toDbFunctionError } from '../../lib/db.js';
import type { ChatSessionRow } from '../../infrastructure/repositories/ChatSessionRepository.js';
import { publicCreatorIdSql } from '../creator/public-author.js';
import { throwDbError } from './errors.js';

const TIMEOUT_MS = 5_000;
/** 发布、接手的函数自带 5 秒语句超时；这里多留一点给连接排队。 */
const WRITE_TIMEOUT_MS = 8_000;

async function rows<T>(sql: Prisma.Sql, what: string): Promise<T[]> {
  try {
    return await queryRestShapedRows<T>(sql, AbortSignal.timeout(TIMEOUT_MS));
  } catch (cause) {
    throwDbError(toDbFunctionError(cause), what);
  }
}

async function call<T>(sql: Prisma.Sql, what: string, timeoutMs = TIMEOUT_MS): Promise<T> {
  const { data, error } = await callDbFunction<T>(sql, AbortSignal.timeout(timeoutMs));
  if (error) throwDbError(error, what);
  if (data === null) throw new Error(`${what}没有返回结果`);
  return data;
}

// ── 分享条件 ──────────────────────────────────────────────────────────────

export interface ShareStatusRow {
  character_id: string;
  story_turns: number;
  own_turns: number;
  creator_test: boolean;
  /** 会话所在的卡就是续章（接手来的会话） */
  from_continuation: boolean;
  source_status: ContinuationStatus | null;
  base_character_id: string;
  base_name: string;
  base_avatar_url: string;
  base_public: boolean;
  badge_taps: number;
}

/**
 * 聊天页打开时读一次：轮数按整条分支链算（数据库 session_story_turns），只看本人的会话。
 * 续章按简洁卡的内容接着写，高级卡的对话没有分享入口，返回空。
 */
export async function readShareStatus(
  userId: string,
  sessionId: string
): Promise<ShareStatusRow | null> {
  const [row] = await rows<ShareStatusRow>(
    Prisma.sql`select s.character_id, st.story_turns, st.own_turns, s.creator_test,
        cc.character_id is not null as from_continuation, cc.status as source_status,
        b.id as base_character_id, b.name as base_name, b.avatar_url as base_avatar_url,
        app_core.can_discover_character(b.id) as base_public,
        coalesce(m.count, 0)::int as badge_taps
      from experience.chat_sessions s
      cross join lateral experience.session_story_turns(s.id) st
      left join app_core.character_continuations cc on cc.character_id = s.character_id
      join app_core.characters b on b.id = coalesce(cc.base_character_id, s.character_id)
      left join features.user_marks m on m.user_id = s.user_id and m.mark_key = ${CONTINUATION_BADGE_MARK_KEY}
      where s.id = ${sessionId}::uuid and s.user_id = ${userId}::uuid and s.deleted_at is null
        and not exists (select 1 from app_core.character_creations cr
          where cr.character_id = s.character_id and cr.card_format = 'advanced')`,
    '读取分享条件'
  );
  return row ?? null;
}

/** 与 publish_continuation 的校验同序：先看能不能分享，再看轮数够不够。最终以数据库函数为准。 */
export function toShareView(row: ShareStatusRow): ConversationContinuationShare {
  const showBadge = row.badge_taps < CONTINUATION_BADGE_TAP_LIMIT;
  const base = { story_turns: row.story_turns, own_turns: row.own_turns, show_badge: showBadge };
  const blocked = (
    reason: NonNullable<ConversationContinuationShare['reason']>,
    remaining = 0
  ): ConversationContinuationShare => ({
    ...base,
    can_share: false,
    reason,
    remaining_turns: remaining,
  });
  if (row.creator_test) return blocked('test_session');
  if (row.source_status === 'taken_down') return blocked('continuation_unavailable');
  if (!row.base_public) return blocked('card_not_public');
  if (row.from_continuation && row.own_turns < CONTINUATION_RESHARE_OWN_TURNS)
    return blocked('own_turns_not_enough', CONTINUATION_RESHARE_OWN_TURNS - row.own_turns);
  if (row.story_turns < CONTINUATION_MIN_STORY_TURNS)
    return blocked('turns_not_enough', CONTINUATION_MIN_STORY_TURNS - row.story_turns);
  return { ...base, can_share: true, reason: null, remaining_turns: 0 };
}

// ── 发布、接手 ─────────────────────────────────────────────────────────────

export interface PublishResult {
  character_id: string;
  name: string;
  story_turns: number;
  exposed_turns: ContinuationExposedTurns;
  status: ContinuationStatus;
}

export async function publishContinuation(input: {
  userId: string;
  sessionId: string;
  requestId: string;
  title: string | null;
  description: string | null;
  coverAssetId: string;
  exposedTurns: ContinuationExposedTurns;
  recommendedModelId: string | null;
  settings: { card?: Record<string, unknown>; play?: Record<string, unknown> };
  names: string[];
  sharerName: string;
}): Promise<PublishResult> {
  return call<PublishResult>(
    Prisma.sql`app_core.publish_continuation(
      p_user_id => ${input.userId}::uuid,
      p_session_id => ${input.sessionId}::uuid,
      p_request_id => ${input.requestId}::uuid,
      p_title => ${input.title}::text,
      p_description => ${input.description}::text,
      p_cover_asset_id => ${input.coverAssetId}::uuid,
      p_exposed_turns => ${input.exposedTurns}::int,
      p_recommended_model_id => ${input.recommendedModelId}::text,
      p_settings => ${JSON.stringify(input.settings)}::jsonb,
      p_names => ${input.names}::text[],
      p_sharer_name => ${input.sharerName}::text
    )`,
    '发布续章',
    WRITE_TIMEOUT_MS
  );
}

/** 返回接手者能看到的那段会话（种子会话的普通分支）。同一请求号重放返回同一段。 */
export async function forkContinuation(
  userId: string,
  characterId: string,
  requestId: string
): Promise<ChatSessionRow> {
  const row = await call<ChatSessionRow>(
    Prisma.sql`experience.fork_continuation(
      p_user_id => ${userId}::uuid,
      p_character_id => ${characterId}::uuid,
      p_request_id => ${requestId}::uuid
    )`,
    '接手续章',
    WRITE_TIMEOUT_MS
  );
  if (!row.id || row.user_id !== userId || row.character_id !== characterId)
    throw new Error('接手续章结果字段不完整');
  return { ...row, continuation_fork: true };
}

/** 分享者撤回 / 重新公开（运营下架走 admin，不经这里）。 */
/** sharerUserId 为 null = 运营操作，三种状态都能切；分享者只能在公开和撤回之间切，被下架后改不了。 */
export async function setContinuationStatus(
  sharerUserId: string | null,
  characterId: string,
  status: ContinuationStatus
): Promise<void> {
  await call<Record<string, unknown>>(
    Prisma.sql`app_core.set_continuation_status(
      p_character_id => ${characterId}::uuid,
      p_status => ${status}::text,
      p_sharer_user_id => ${sharerUserId}::uuid
    )`,
    '修改续章状态'
  );
}

export async function updateContinuationProfile(input: {
  userId: string;
  characterId: string;
  name?: string;
  description?: string;
  coverAssetId?: string;
}): Promise<void> {
  await call<Record<string, unknown>>(
    Prisma.sql`app_core.update_continuation_profile(
      p_user_id => ${input.userId}::uuid,
      p_character_id => ${input.characterId}::uuid,
      p_name => ${input.name ?? null}::text,
      p_description => ${input.description ?? null}::text,
      p_cover_asset_id => ${input.coverAssetId ?? null}::uuid
    )`,
    '修改续章资料'
  );
}

// ── 详情 ────────────────────────────────────────────────────────────────

export interface ContinuationDetailRow {
  id: string;
  name: string;
  description: string;
  avatar_url: string;
  tags: unknown;
  creator_notes: string;
  sharer_user_id: string | null;
  display_name: string | null;
  tg_first_name: string | null;
  sharer_creator_id: string | null;
  status: ContinuationStatus;
  exposed_turns: ContinuationExposedTurns;
  story_turns: number;
  recommended_model_id: string | null;
  settings_snapshot: { card?: Record<string, unknown>; play?: Record<string, unknown> };
  base_character_id: string;
  base_name: string;
  base_avatar_url: string;
  base_available: boolean;
  status_text: string | null;
  memory_bar_snapshot: unknown;
  memory_bar_anchor_turn: number | null;
  turns: Array<{
    turn_index: number;
    user_input: string;
    assistant_reply: string;
    postprocess_version: number | null;
    rich_reply_metadata: Record<string, unknown> | null;
  }>;
}

/**
 * 续章详情：只取公开的最后 exposed_turns 轮（隐藏的轮次不出库）。可见性由调用方先用 can_use_character 判过。
 * 轮次用快照编号，和接手后会话里看到的一致。
 */
export async function readContinuationDetail(
  characterId: string
): Promise<ContinuationDetailRow | null> {
  const [row] = await rows<ContinuationDetailRow>(
    Prisma.sql`select c.id, c.name, c.description, c.avatar_url, c.tags, c.creator_notes,
        cc.sharer_user_id, u.display_name, u.tg_first_name,
        case when cc.sharer_user_id is not null
          then ${publicCreatorIdSql(Prisma.sql`cc.sharer_user_id`)} end as sharer_creator_id,
        cc.status, cc.exposed_turns, cc.story_turns, cc.recommended_model_id, cc.settings_snapshot,
        cc.base_character_id, b.name as base_name, b.avatar_url as base_avatar_url,
        app_core.can_discover_character(cc.base_character_id) as base_available,
        snap.status_text, snap.memory_bar_snapshot, snap.memory_bar_anchor_turn,
        coalesce((select jsonb_agg(jsonb_build_object(
            'turn_index', t.turn_index,
            'user_input', t.user_input, 'assistant_reply', t.assistant_reply,
            'postprocess_version', t.postprocess_version, 'rich_reply_metadata', t.rich_reply_metadata)
            order by t.turn_index)
          from experience.continuation_snapshot_turns t
          where t.character_id = cc.character_id
            and t.turn_index > snap.turn_count - cc.exposed_turns), '[]'::jsonb) as turns
      from app_core.character_continuations cc
      join app_core.characters c on c.id = cc.character_id
      join app_core.characters b on b.id = cc.base_character_id
      join experience.continuation_snapshots snap on snap.character_id = cc.character_id
      left join app_core.users u on u.id = cc.sharer_user_id
      where cc.character_id = ${characterId}::uuid`,
    '读取续章详情'
  );
  return row ?? null;
}

/** 「TA 还这样玩」：只取玩法那 5 项（可见性由调用方判过）。 */
export async function readPlaySettings(
  characterId: string
): Promise<{ play: Record<string, unknown>; sharerName: string } | null> {
  const [row] = await rows<{ play: Record<string, unknown> | null; sharer_name: string }>(
    Prisma.sql`select cc.settings_snapshot -> 'play' as play, c.creator as sharer_name
      from app_core.character_continuations cc join app_core.characters c on c.id = cc.character_id
      where cc.character_id = ${characterId}::uuid`,
    '读取续章玩法'
  );
  return row ? { play: row.play ?? {}, sharerName: row.sharer_name } : null;
}
