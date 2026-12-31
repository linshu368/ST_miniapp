/** 玩家这一侧：逛市场、已拥有、生效中、换范围、取舍。 */
import { Prisma } from '@prisma/client';
import {
  CARD_MOD_LIMITS,
  CardModChoicesSchema,
  CardModContentSchema,
  cardModFacts,
  emptyCardModChoices,
  type ActiveCardMod,
  type CardModActiveData,
  type CardModChoices,
  type CardModContentFilter,
  type CardModFacts,
  type CardModItem,
  type CardModLibraryData,
  type CardModMarketData,
  type CardModMarketQuery,
  type CardModScope,
  type CardModSort,
  type CreatorVisibility,
} from '@miniapp/shared';
import { throwConversationRpcError } from '../../infrastructure/repositories/conversation-errors.js';
import { callDbFunction, queryRestShapedRows } from '../../lib/db.js';
import { isOfficialCreator } from '../creator/official.js';
import { publicAuthorName } from '../creator/public-author.js';
import { cardModFailure, UNPUBLISHED_CHANGES } from './repository.js';
import { choicesOf, ENABLED_IN_SESSION, FACT_COLUMNS, factsOf, VISIBLE_MOD } from './runtime.js';

const TIMEOUT_MS = 6_000;
const PAGE_SIZE = 20;
const MAX_TAGS = 12;

interface ItemRow extends CardModFacts {
  id: string;
  owner_user_id: string;
  display_name: string | null;
  tg_first_name: string | null;
  visibility: CreatorVisibility;
  character_id: string | null;
  character_name: string | null;
  title: string;
  summary: string;
  tags: string[];
  recommended_model: string;
  owned: boolean;
  unpublished_changes: boolean;
  used_count: number;
  active_count: number;
}

/** 列表要的列；外层要有 m（MOD）和 v（该看到的那一版），再接上 ITEM_JOINS。 */
const itemColumns = (userId: string) => Prisma.sql`m.id, m.owner_user_id, author.display_name,
  author.tg_first_name, m.visibility, m.character_id, c.name as character_name,
  v.title, v.summary, v.tags, v.recommended_model, ${FACT_COLUMNS},
  case when m.owner_user_id = ${userId}::uuid then ${UNPUBLISHED_CHANGES} else false end as unpublished_changes,
  (m.owner_user_id = ${userId}::uuid or exists (
    select 1 from experience.user_card_mods mine
    where mine.mod_id = m.id and mine.user_id = ${userId}::uuid and mine.removed_at is null
  )) as owned, stats.used_count, stats.active_count`;
const ITEM_JOINS = Prisma.sql`
  join app_core.users author on author.id = m.owner_user_id
  left join app_core.characters c on c.id = m.character_id
  left join lateral (
    select count(*)::int as used_count, count(*) filter (where exists (
      select 1 from experience.card_mod_enables still
      where still.mod_id = u.mod_id and still.user_id = u.user_id
    ))::int as active_count
    from experience.user_card_mods u where u.mod_id = m.id
  ) stats on true`;

const toItem = (row: ItemRow, userId: string): CardModItem => ({
  id: row.id,
  title: row.title,
  summary: row.summary,
  tags: row.tags,
  recommended_model: row.recommended_model,
  // 官方发布的不写作者名
  author_name: isOfficialCreator(row.owner_user_id) ? '' : publicAuthorName(row),
  mine: row.owner_user_id === userId,
  owned: row.owned,
  state: 'ready',
  unpublished_changes: row.unpublished_changes,
  visibility: row.visibility,
  character: row.character_id ? { id: row.character_id, name: row.character_name ?? '' } : null,
  facts: factsOf(row),
  used_count: row.used_count,
  active_count: row.active_count,
});

const PROMPT_CHARS = Prisma.sql`(v.system_chars + v.pre_chars + v.post_chars + v.world_book_chars)`;
const ORDER: Record<CardModSort, Prisma.Sql> = {
  score: Prisma.sql`stats.active_count desc, stats.used_count desc`,
  newest: Prisma.sql`m.first_shared_at desc`,
  used: Prisma.sql`stats.used_count desc`,
  // 只有一两个人用过的，在用率没有意义，排到后面
  kept: Prisma.sql`case when stats.used_count >= 5
    then stats.active_count::float8 / stats.used_count end desc nulls last, stats.active_count desc`,
  size: Prisma.sql`${PROMPT_CHARS} desc`,
};
const HAS: Record<CardModContentFilter, Prisma.Sql> = {
  world_book: Prisma.sql`v.world_book_count > 0`,
  model_params: Prisma.sql`v.has_model_params`,
  custom_css: Prisma.sql`v.has_css`,
  background: Prisma.sql`(v.has_background_desktop or v.has_background_mobile)`,
  text_rules: Prisma.sql`v.text_rule_count > 0`,
};

const kindOf = (kind: CardModMarketQuery['kind'], characterId: string | undefined) =>
  kind === 'card'
    ? Prisma.sql`m.for_one_card and m.character_id = ${characterId ?? null}::uuid`
    : Prisma.sql`not m.for_one_card`;
const MARKET = Prisma.sql`from app_core.card_mods m
  join app_core.card_mod_versions v on v.id = m.shared_version_id`;
const LISTED = Prisma.sql`m.visibility = 'public' and m.deleted_at is null`;

export async function readCardModMarket(
  userId: string,
  query: CardModMarketQuery
): Promise<CardModMarketData> {
  const { kind, character_id, page } = query;
  // % 和 _ 在 LIKE 里有特殊含义，玩家搜的是字面
  const pattern = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
  const search = query.q
    ? Prisma.sql`and (v.title ilike ${pattern} or v.summary ilike ${pattern}
        or array_to_string(v.tags, ' ') ilike ${pattern}
        or (coalesce(nullif(btrim(author.display_name), ''), author.tg_first_name) ilike ${pattern}))`
    : Prisma.empty;
  const [rows, facets] = await Promise.all([
    queryRestShapedRows<ItemRow>(
      Prisma.sql`select ${itemColumns(userId)} ${MARKET} ${ITEM_JOINS}
        where ${LISTED} and ${kindOf(kind, character_id)} ${search}
          ${query.has ? Prisma.sql`and ${HAS[query.has]}` : Prisma.empty}
          ${query.tag ? Prisma.sql`and ${query.tag} = any(v.tags)` : Prisma.empty}
        order by ${ORDER[query.sort]}, m.first_shared_at desc, m.id
        limit ${PAGE_SIZE + 1} offset ${(page - 1) * PAGE_SIZE}`,
      AbortSignal.timeout(TIMEOUT_MS)
    ),
    queryRestShapedRows<{ general: number; card: number; tags: string[] }>(
      Prisma.sql`select
          (select count(*)::int from app_core.card_mods m
            where ${LISTED} and ${kindOf('general', undefined)}) as general,
          (select count(*)::int from app_core.card_mods m
            where ${LISTED} and ${kindOf('card', character_id)}) as card,
          coalesce((select jsonb_agg(top.tag) from (
            select tag ${MARKET} cross join lateral unnest(v.tags) tag
            where ${LISTED} and ${kindOf(kind, character_id)}
            group by tag order by count(*) desc, tag limit ${MAX_TAGS}
          ) top), '[]'::jsonb) as tags`,
      AbortSignal.timeout(TIMEOUT_MS)
    ),
  ]);
  const facet = facets[0]!;
  return {
    items: rows.slice(0, PAGE_SIZE).map((row) => toItem(row, userId)),
    page,
    has_more: rows.length > PAGE_SIZE,
    counts: { general: facet.general, card: facet.card },
    tags: facet.tags,
  };
}

export async function readCardModLibrary(userId: string): Promise<CardModLibraryData> {
  const [published, drafts, used] = await Promise.all([
    queryRestShapedRows<ItemRow & { updated_at: string }>(
      Prisma.sql`select ${itemColumns(userId)}, m.updated_at from app_core.card_mods m
        join app_core.card_mod_versions v on v.id = m.published_version_id ${ITEM_JOINS}
        where m.owner_user_id = ${userId}::uuid and m.deleted_at is null`,
      AbortSignal.timeout(TIMEOUT_MS)
    ),
    queryRestShapedRows<{ id: string; content_detail: unknown; updated_at: string }>(
      Prisma.sql`select m.id, m.content_detail, m.updated_at from app_core.card_mods m
        where m.owner_user_id = ${userId}::uuid and m.deleted_at is null
          and m.published_version_id is null`,
      AbortSignal.timeout(TIMEOUT_MS)
    ),
    queryRestShapedRows<ItemRow>(
      Prisma.sql`select ${itemColumns(userId)} from experience.user_card_mods e
        ${VISIBLE_MOD} ${ITEM_JOINS}
        where e.user_id = ${userId}::uuid and e.removed_at is null
          and m.owner_user_id <> e.user_id
        order by e.added_at desc, m.id`,
      AbortSignal.timeout(TIMEOUT_MS)
    ),
  ]);
  const mine = [
    ...published.map((row) => ({ at: row.updated_at, item: toItem(row, userId) })),
    ...drafts.map((row) => ({ at: row.updated_at, item: draftItem(row.id, row.content_detail) })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return { items: [...mine.map(({ item }) => item), ...used.map((row) => toItem(row, userId))] };
}

function draftItem(id: string, detail: unknown): CardModItem {
  const content = CardModContentSchema.parse(detail);
  return {
    id,
    title: content.info.title,
    summary: content.info.summary,
    tags: content.info.tags,
    recommended_model: content.display.recommended_model,
    author_name: '',
    mine: true,
    owned: true,
    state: 'draft',
    unpublished_changes: false,
    visibility: 'private',
    character: null,
    facts: cardModFacts(content),
    used_count: 0,
    active_count: 0,
  };
}

/** 不带对话时只看全局的：独立市场页不属于哪段对话。 */
export async function readActiveCardMods(
  userId: string,
  sessionId: string | undefined
): Promise<CardModActiveData> {
  const source = sessionId
    ? Prisma.sql`experience.chat_sessions s ${ENABLED_IN_SESSION}`
    : Prisma.sql`experience.card_mod_enables e`;
  const where = sessionId
    ? Prisma.sql`s.id = ${sessionId}::uuid and s.user_id = ${userId}::uuid and s.deleted_at is null`
    : Prisma.sql`e.user_id = ${userId}::uuid and e.scope = 'global'`;
  const [rows, choices] = await Promise.all([
    queryRestShapedRows<ItemRow & { scope: CardModScope; enabled_at: string }>(
      Prisma.sql`select ${itemColumns(userId)}, e.scope, e.enabled_at
        from ${source} ${VISIBLE_MOD} ${ITEM_JOINS}
        where ${where} order by e.enabled_at, e.id`,
      AbortSignal.timeout(TIMEOUT_MS)
    ),
    sessionId ? readChoices(sessionId, userId) : emptyCardModChoices(),
  ]);
  const items = rows.map(
    (row): ActiveCardMod => ({
      ...toItem(row, userId),
      scope: row.scope,
      enabled_at: row.enabled_at,
    })
  );
  return { items, choices };
}

async function readChoices(sessionId: string, userId: string): Promise<CardModChoices> {
  const rows = await queryRestShapedRows<{ choices: unknown }>(
    Prisma.sql`select choices.choices_detail as choices
      from experience.advanced_chat_mod_choices choices
      join experience.chat_sessions s on s.id = choices.session_id
      where s.id = ${sessionId}::uuid and s.user_id = ${userId}::uuid`,
    AbortSignal.timeout(TIMEOUT_MS)
  );
  return choicesOf(rows[0]?.choices);
}

export async function setCardModScope(input: {
  userId: string;
  modId: string;
  scope: CardModScope | null;
  sessionId: string | undefined;
}): Promise<void> {
  const { error } = await callDbFunction<unknown>(
    Prisma.sql`experience.set_card_mod_scope(${input.userId}::uuid, ${input.modId}::uuid,
      ${input.scope}::text, ${input.sessionId ?? null}::uuid, ${CARD_MOD_LIMITS.active}::integer)`,
    AbortSignal.timeout(TIMEOUT_MS),
    { returnsVoid: true }
  );
  if (error) throw cardModFailure(error.code ?? 'UNKNOWN', 'card mod scope failed');
}

export async function dropCardMod(userId: string, modId: string): Promise<void> {
  const { error } = await callDbFunction<unknown>(
    Prisma.sql`experience.drop_card_mod(${userId}::uuid, ${modId}::uuid)`,
    AbortSignal.timeout(TIMEOUT_MS),
    { returnsVoid: true }
  );
  if (error) throw cardModFailure(error.code ?? 'UNKNOWN', 'card mod drop failed');
}

export async function saveCardModChoices(input: {
  sessionId: string;
  userId: string;
  choices: CardModChoices;
}): Promise<CardModChoices> {
  const { data, error } = await callDbFunction<unknown>(
    Prisma.sql`experience.save_advanced_chat_mod_choices(${input.userId}::uuid,
      ${input.sessionId}::uuid, ${JSON.stringify(input.choices)}::jsonb)`,
    AbortSignal.timeout(TIMEOUT_MS)
  );
  if (error) throwConversationRpcError(error, '保存 MOD 取舍失败');
  return CardModChoicesSchema.parse(data);
}
