/**
 * 续章的只读查询：卡片摘要（底卡详情那一排、搜索、收藏、作者空间、我的创作）。
 * 公开列表只出「可发现」的续章（公开、分享者在、底卡可发现，与 app_core.can_discover_character 同口径），
 * 接手人数只用来排序，不返回给别人。
 */
import { Prisma } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import {
  CONTINUATION_START_PARAM_PREFIX,
  type AdminContinuation,
  type ContinuationStatus,
  type ContinuationSummary,
  type MyContinuationSummary,
} from '@miniapp/shared';
import { queryRestShapedRows, toDbFunctionError } from '../../lib/db.js';
import { buildMiniappDeepLink } from '../../lib/telegram-links.js';
import { resolvePublicCreatorCoverUrls } from '../creator/covers.js';
import { publicAuthorName, publicCreatorIdSql } from '../creator/public-author.js';

const TIMEOUT_MS = 5_000;
const COVER_PREFIX = 'creator-cover:';

export interface ContinuationSummaryRow {
  id: string;
  name: string;
  description: string;
  avatar_url: string;
  tags: unknown;
  display_name: string | null;
  tg_first_name: string | null;
  base_character_id: string;
  base_name: string;
  story_turns: number;
}

/** 摘要用到的列：续章卡行 c、续章 cc、底卡 b、分享者 u（昵称取现在的，不取发布时写进卡行的）。 */
const SUMMARY_COLUMNS = Prisma.sql`c.id, c.name, left(c.description, 120) as description, c.avatar_url, c.tags,
  u.display_name, u.tg_first_name, cc.base_character_id, b.name as base_name, cc.story_turns`;
const SUMMARY_FROM = Prisma.sql`app_core.character_continuations cc
  join app_core.characters c on c.id = cc.character_id
  join app_core.characters b on b.id = cc.base_character_id
  left join app_core.users u on u.id = cc.sharer_user_id`;
/** 可发现：这里先按续章自己的列过滤（走索引），底卡再用数据库同一个判定函数。 */
const DISCOVERABLE = Prisma.sql`cc.status = 'public' and cc.sharer_user_id is not null
  and app_core.can_discover_character(cc.base_character_id)`;
const FORK_COUNT = Prisma.sql`(select count(*) from app_core.character_access_grants g
  where g.character_id = cc.character_id)`;

async function query<T>(sql: Prisma.Sql, what: string): Promise<T[]> {
  try {
    return await queryRestShapedRows<T>(sql, AbortSignal.timeout(TIMEOUT_MS));
  } catch (cause) {
    throw new Error(`${what}失败（${toDbFunctionError(cause).code ?? 'unknown'}）`, { cause });
  }
}

/** 封面只会是分享者自己的素材（creator-cover:<id>），一批签名；签名失败的格子没有图，不拖垮整页。 */
export async function toContinuationSummaries(
  rows: ContinuationSummaryRow[],
  log: FastifyBaseLogger
): Promise<ContinuationSummary[]> {
  const coverIds = rows
    .filter((row) => row.avatar_url.startsWith(COVER_PREFIX))
    .map((row) => row.avatar_url.slice(COVER_PREFIX.length));
  const signed = coverIds.length
    ? await resolvePublicCreatorCoverUrls(coverIds, log)
    : new Map<string, string>();
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    avatar_url: signed.get(row.avatar_url.slice(COVER_PREFIX.length)) ?? '',
    personality_tags: Array.isArray(row.tags)
      ? row.tags.filter((tag): tag is string => typeof tag === 'string')
      : [],
    author_name: publicAuthorName(row),
    is_featured: false,
    kind: 'continuation',
    continuation: {
      base_character_id: row.base_character_id,
      base_character_name: row.base_name,
      story_turns: row.story_turns,
    },
  }));
}

/** hot 按接手人数，new 按发布时间。 */
function orderBy(sort: 'hot' | 'new'): Prisma.Sql {
  return sort === 'hot'
    ? Prisma.sql`order by forks desc, cc.created_at desc, c.id`
    : Prisma.sql`order by cc.created_at desc, c.id`;
}

/** 底卡详情「玩家的续章」：hot 按接手人数，new 按发布时间。底卡不可发现时整排不出。 */
export async function listContinuationsForBase(input: {
  baseCharacterId: string;
  sort: 'hot' | 'new';
  page: number;
  limit: number;
}): Promise<{ total: number; rows: ContinuationSummaryRow[] }> {
  const rows = await query<ContinuationSummaryRow & { total: number }>(
    Prisma.sql`select ${SUMMARY_COLUMNS}, ${FORK_COUNT} as forks, count(*) over()::int as total
      from ${SUMMARY_FROM}
      where cc.base_character_id = ${input.baseCharacterId}::uuid and ${DISCOVERABLE}
      ${orderBy(input.sort)}
      limit ${input.limit} offset ${(input.page - 1) * input.limit}`,
    '读取续章列表'
  );
  return { total: rows[0]?.total ?? 0, rows };
}

/** PostgREST 风格的 like 转义：%、_、\ 前加反斜杠。 */
function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

/** 大厅里的续章：有词时搜标题、简介、底卡名、分享者昵称，没词就是全部公开的。 */
export async function listLobbyContinuations(input: {
  q?: string;
  sort: 'hot' | 'new';
  limit: number;
}): Promise<ContinuationSummaryRow[]> {
  return query<ContinuationSummaryRow>(
    Prisma.sql`select ${SUMMARY_COLUMNS}, ${FORK_COUNT} as forks
      from ${SUMMARY_FROM}
      where ${DISCOVERABLE} ${input.q ? matchesText(input.q) : Prisma.empty}
      ${orderBy(input.sort)}
      limit ${input.limit}`,
    '读取大厅续章'
  );
}

function matchesText(q: string): Prisma.Sql {
  const pattern = likePattern(q);
  return Prisma.sql`and (c.name ilike ${pattern} escape '\\' or c.description ilike ${pattern} escape '\\'
        or b.name ilike ${pattern} escape '\\'
        -- 署名和卡上显示的一致：有公开昵称用公开昵称，否则用 TG 名
        or coalesce(nullif(btrim(u.display_name), ''), u.tg_first_name) ilike ${pattern} escape '\\')`;
}

/** 收藏里的续章：按 id 取摘要（收藏函数已按 can_use_character 过滤过）。 */
export async function readContinuationSummaryRows(
  ids: string[]
): Promise<ContinuationSummaryRow[]> {
  if (ids.length === 0) return [];
  return query<ContinuationSummaryRow>(
    Prisma.sql`select ${SUMMARY_COLUMNS} from ${SUMMARY_FROM}
      where cc.character_id = any(${ids}::uuid[])`,
    '读取续章摘要'
  );
}

/** 作者空间「续章」一栏：按公开 id 找分享者（续章表不大，算 md5 比对即可）。 */
export async function listCreatorSpaceContinuations(
  publicId: string,
  page: number,
  pageSize: number
): Promise<{ rows: ContinuationSummaryRow[]; hasMore: boolean }> {
  const rows = await query<ContinuationSummaryRow>(
    Prisma.sql`select ${SUMMARY_COLUMNS}
      from ${SUMMARY_FROM}
      where ${publicCreatorIdSql(Prisma.sql`cc.sharer_user_id`)} = ${publicId}::uuid and ${DISCOVERABLE}
      order by cc.created_at desc, c.id
      limit ${pageSize + 1} offset ${(page - 1) * pageSize}`,
    '读取作者空间续章'
  );
  return { rows: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
}

interface MyContinuationRow extends ContinuationSummaryRow {
  status: ContinuationStatus;
  created_at: string;
  fork_count: number;
  earned_credits: number | string;
}

/** 分享者自己的续章（含撤回、下架的），带接手人数与累计奖励（和创作数据同口径：实际到账减退款追回）。 */
export async function listMyContinuations(
  userId: string,
  log: FastifyBaseLogger
): Promise<MyContinuationSummary[]> {
  const rows = await query<MyContinuationRow>(
    Prisma.sql`select ${SUMMARY_COLUMNS}, cc.status, cc.created_at, ${FORK_COUNT}::int as fork_count,
        coalesce((select sum(r.credited_amount - r.reversal_recovered_amount)
          from billing.continuation_share_rewards r
          where r.character_id = cc.character_id and r.sharer_user_id = cc.sharer_user_id), 0) as earned_credits
      from ${SUMMARY_FROM}
      where cc.sharer_user_id = ${userId}::uuid
      order by cc.created_at desc
      limit 200`,
    '读取我的续章'
  );
  const summaries = await toContinuationSummaries(rows, log);
  return Promise.all(
    summaries.map(async (summary, index) => {
      const row = rows[index]!;
      return {
        ...summary,
        status: row.status,
        created_at: row.created_at,
        fork_count: Number(row.fork_count),
        earned_credits: Number(row.earned_credits),
        telegram_link: await continuationTelegramLink(summary.id),
      };
    })
  );
}

/** 运营看一张续章：含撤回、下架的，不受底卡是否公开影响。 */
export async function readAdminContinuation(id: string): Promise<AdminContinuation | null> {
  const [row] = await query<MyContinuationRow & { status_changed_at: string }>(
    Prisma.sql`select ${SUMMARY_COLUMNS}, cc.status, cc.status_changed_at,
        ${FORK_COUNT}::int as fork_count
      from ${SUMMARY_FROM}
      where cc.character_id = ${id}::uuid`,
    '运营读取续章'
  );
  if (!row) return null;
  return {
    id: row.id,
    title: row.name,
    status: row.status,
    status_changed_at: row.status_changed_at,
    base_character_id: row.base_character_id,
    base_character_name: row.base_name,
    sharer_name: publicAuthorName(row),
    story_turns: row.story_turns,
    fork_count: Number(row.fork_count),
  };
}

/** 小程序深链；机器人用户名进程内缓存，取不到返回 null（前端在 Web / Android 自己拼网页链接）。 */
export function continuationTelegramLink(characterId: string): Promise<string | null> {
  return buildMiniappDeepLink(`${CONTINUATION_START_PARAM_PREFIX}${characterId}`);
}

/** 是不是续章卡（建会话、卡详情分流用）。 */
export async function isContinuationCard(characterId: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    Prisma.sql`select character_id as id from app_core.character_continuations
      where character_id = ${characterId}::uuid`,
    '判断续章'
  );
  return rows.length > 0;
}
