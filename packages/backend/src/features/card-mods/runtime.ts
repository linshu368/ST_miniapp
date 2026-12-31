/** 对话里启用的 MOD：每轮拼提示词、进对话页显示时各取需要的那部分。没启用的对话只多一次很轻的查询。 */
import { Prisma } from '@prisma/client';
import {
  CardModChoicesSchema,
  CardModContentSchema,
  cardModPromptLayer,
  emptyCardModChoices,
  emptyCardModPromptLayer,
  resolveCardMods,
  type AdvancedModelParams,
  type AdvancedTextRule,
  type CardModChoices,
  type CardModContent,
  type CardModFacts,
  type CardModField,
  type CardModPromptLayer,
  type CardModScope,
} from '@miniapp/shared';
import { queryRestShapedRows } from '../../lib/db.js';
import { RecentMap } from '../../lib/recent-map.js';

const TIMEOUT_MS = 5_000;

/** 发布时算好的数字，列名和 CardModFacts 一致 */
export const FACT_COLUMNS = Prisma.sql`v.system_chars, v.pre_chars, v.post_chars, v.world_book_chars,
  v.world_book_count, v.text_rule_count, v.has_css, v.has_background_desktop,
  v.has_background_mobile, v.has_model_params`;
export const factsOf = (row: CardModFacts): CardModFacts => ({
  system_chars: row.system_chars,
  pre_chars: row.pre_chars,
  post_chars: row.post_chars,
  world_book_chars: row.world_book_chars,
  world_book_count: row.world_book_count,
  text_rule_count: row.text_rule_count,
  has_css: row.has_css,
  has_background_desktop: row.has_background_desktop,
  has_background_mobile: row.has_background_mobile,
  has_model_params: row.has_model_params,
});
/**
 * 每个人该看到哪一版：作者用自己最后一次发布的，别人用最后一次公开的。
 * 作者删掉后自己就停用了，别人手里的不受影响。要求外层表别名是 e（带 user_id、mod_id）。
 */
export const VISIBLE_MOD = Prisma.sql`
  join app_core.card_mods m on m.id = e.mod_id
    and (m.owner_user_id <> e.user_id or m.deleted_at is null)
  join app_core.card_mod_versions v
    on v.id = case when m.owner_user_id = e.user_id then m.published_version_id else m.shared_version_id end`;
/** 管得到这段对话的启用记录；外层表别名 s 是会话。 */
export const ENABLED_IN_SESSION = Prisma.sql`
  join experience.card_mod_enables e on e.user_id = s.user_id and (
    e.scope = 'global'
    or (e.scope = 'character' and e.character_id = s.character_id)
    or (e.scope = 'session' and e.session_id = s.id))`;

interface EnabledRow extends CardModFacts {
  id: string;
  scope: CardModScope;
  version_id: string;
  choices: unknown;
}
interface EnabledMod {
  id: string;
  scope: CardModScope;
  versionId: string;
  facts: CardModFacts;
}

export const choicesOf = (value: unknown): CardModChoices =>
  value === null || value === undefined ? emptyCardModChoices() : CardModChoicesSchema.parse(value);

async function readEnabled(
  sessionId: string,
  userId: string
): Promise<{ enabled: EnabledMod[]; choices: CardModChoices }> {
  const rows = await queryRestShapedRows<EnabledRow>(
    Prisma.sql`select e.mod_id as id, e.scope, v.id as version_id, ${FACT_COLUMNS},
        choices.choices_detail as choices
      from experience.chat_sessions s ${ENABLED_IN_SESSION} ${VISIBLE_MOD}
      left join experience.advanced_chat_mod_choices choices on choices.session_id = s.id
      where s.id = ${sessionId}::uuid and s.user_id = ${userId}::uuid
      order by e.enabled_at, e.id`,
    AbortSignal.timeout(TIMEOUT_MS)
  );
  return {
    enabled: rows.map((row) => ({
      id: row.id,
      scope: row.scope,
      versionId: row.version_id,
      facts: factsOf(row),
    })),
    choices: choicesOf(rows[0]?.choices),
  };
}

type Part = 'prompt' | 'display';
/** 版本不可变，按编号缓存，按字数封顶 */
const parts: { [P in Part]: RecentMap<CardModContent[P]> } = {
  prompt: new RecentMap(10_000_000),
  display: new RecentMap(5_000_000),
};
const COLUMN = {
  prompt: Prisma.sql`v.prompt_snapshot`,
  display: Prisma.sql`v.display_snapshot`,
} as const;

async function readParts<P extends Part>(
  part: P,
  mods: EnabledMod[]
): Promise<Map<string, CardModContent[P]>> {
  const cache = parts[part] as RecentMap<CardModContent[P]>;
  const found = new Map<string, CardModContent[P]>();
  const missing = new Set<string>();
  for (const { versionId } of mods) {
    const cached = cache.get(versionId);
    if (cached) found.set(versionId, cached);
    else missing.add(versionId);
  }
  if (!missing.size) return found;
  const rows = await queryRestShapedRows<{ id: string; content: unknown; chars: number }>(
    Prisma.sql`select v.id, ${COLUMN[part]} as content, length(${COLUMN[part]}::text) as chars
      from app_core.card_mod_versions v where v.id = any(${[...missing]}::uuid[])`,
    AbortSignal.timeout(TIMEOUT_MS)
  );
  for (const row of rows) {
    const content = CardModContentSchema.shape[part].parse(row.content) as CardModContent[P];
    cache.set(row.id, content, row.chars);
    found.set(row.id, content);
  }
  return found;
}

export async function readCardModPrompts(
  sessionId: string,
  userId: string
): Promise<{ layer: CardModPromptLayer; count: number }> {
  const { enabled, choices } = await readEnabled(sessionId, userId);
  if (!enabled.length) return { layer: emptyCardModPromptLayer(), count: 0 };
  const prompts = await readParts('prompt', enabled);
  return {
    layer: cardModPromptLayer(enabled, choices, ({ versionId }) => prompts.get(versionId)),
    count: enabled.length,
  };
}

export interface CardModDisplayLayer {
  count: number;
  custom_css: string;
  background_desktop: string;
  background_mobile: string;
  text_rules: AdvancedTextRule[];
  model_params: AdvancedModelParams | null;
}

export async function readCardModDisplay(
  sessionId: string,
  userId: string
): Promise<CardModDisplayLayer> {
  const { enabled, choices } = await readEnabled(sessionId, userId);
  const usedFor = (field: CardModField) => resolveCardMods(enabled, choices, field).used;
  const [displays, prompts] = await Promise.all([
    readParts('display', [
      ...usedFor('custom_css'),
      ...usedFor('background_desktop'),
      ...usedFor('background_mobile'),
    ]),
    readParts('prompt', [...usedFor('text_rules'), ...usedFor('model_params')]),
  ]);
  const display = (field: 'custom_css' | 'background_desktop' | 'background_mobile') =>
    displays.get(usedFor(field)[0]?.versionId ?? '')?.[field] ?? '';
  return {
    count: enabled.length,
    custom_css: display('custom_css'),
    background_desktop: display('background_desktop'),
    background_mobile: display('background_mobile'),
    text_rules: usedFor('text_rules').flatMap(
      ({ versionId }) => prompts.get(versionId)?.text_rules ?? []
    ),
    model_params: prompts.get(usedFor('model_params')[0]?.versionId ?? '')?.model_params ?? null,
  };
}
