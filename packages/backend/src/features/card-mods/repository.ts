/** 作者自己的 MOD：新建、存草稿、发布、删除。 */
import { Prisma } from '@prisma/client';
import {
  CARD_MOD_TOO_LONG,
  CardModContentSchema,
  cardModFacts,
  cardModPublishProblem,
  type CardMod,
  type CardModContent,
  type CreatorVisibility,
} from '@miniapp/shared';
import { callDbFunction, queryRestShapedRows } from '../../lib/db.js';
import { assertContentSize } from '../advanced-card/convert/index.js';
import { assertImagesOwned, imageUrlsOf } from '../advanced-card/image-refs.js';
import { isOfficialCreator } from '../creator/official.js';

const TIMEOUT_MS = 8_000;
export const cardModFailure = (code: string, message = 'card mod request rejected') =>
  Object.assign(new Error(message), { code });

interface ModRow {
  id: string;
  revision: number;
  visibility: CreatorVisibility;
  character_id: string | null;
  character_name: string | null;
  content_detail: unknown;
  published: boolean;
  created_at: string;
  updated_at: string;
}

const imageRefs = ({ display }: CardModContent): string[] => [
  display.background_desktop,
  display.background_mobile,
];

export async function getCardMod(id: string, ownerId: string): Promise<CardMod> {
  const rows = await queryRestShapedRows<ModRow>(
    Prisma.sql`select m.id, m.revision, m.visibility, m.character_id, c.name as character_name,
        m.content_detail, m.published_version_id is not null as published, m.created_at, m.updated_at
      from app_core.card_mods m left join app_core.characters c on c.id = m.character_id
      where m.id = ${id}::uuid and m.owner_user_id = ${ownerId}::uuid and m.deleted_at is null`,
    AbortSignal.timeout(TIMEOUT_MS)
  );
  const row = rows[0];
  if (!row) throw cardModFailure('P0404');
  const content = CardModContentSchema.parse(row.content_detail);
  return {
    id: row.id,
    revision: row.revision,
    state: row.published ? 'ready' : 'draft',
    visibility: row.visibility,
    character: row.character_id ? { id: row.character_id, name: row.character_name ?? '' } : null,
    content,
    image_urls: await imageUrlsOf(imageRefs(content)),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function mutate(
  ownerId: string,
  id: string,
  action: 'create' | 'save' | 'publish' | 'delete',
  expectedRevision: number | null,
  payload: Record<string, unknown>
): Promise<void> {
  const { error } = await callDbFunction<unknown>(
    Prisma.sql`app_core.mutate_card_mod(${ownerId}::uuid, ${id}::uuid, ${action}::text,
      ${expectedRevision}::integer, ${JSON.stringify(payload)}::jsonb)`,
    AbortSignal.timeout(TIMEOUT_MS),
    { returnsVoid: true }
  );
  // 数据库报错原文可能带正文片段，只往外传错误码
  if (error) throw cardModFailure(error.code ?? 'UNKNOWN', 'card mod write failed');
}

async function assertStorable(content: CardModContent, ownerId: string): Promise<void> {
  assertContentSize(content);
  await assertImagesOwned(imageRefs(content), ownerId);
}

/** 同一个 id 重复提交返回已有的那个，不覆盖。 */
export async function createCardMod(
  id: string,
  ownerId: string,
  content: CardModContent
): Promise<CardMod> {
  await assertStorable(content, ownerId);
  await mutate(ownerId, id, 'create', null, { content });
  return getCardMod(id, ownerId);
}

export async function saveCardMod(input: {
  id: string;
  ownerId: string;
  expectedRevision: number;
  content: CardModContent;
}): Promise<CardMod> {
  await assertStorable(input.content, input.ownerId);
  await mutate(input.ownerId, input.id, 'save', input.expectedRevision, { content: input.content });
  return getCardMod(input.id, input.ownerId);
}

/** 发布前先在这里查：差什么、超没超字数。官方批量导入的不受字数限制。 */
export async function readPublishableCardMod(
  id: string,
  ownerId: string,
  expectedRevision: number
): Promise<CardMod> {
  const mod = await getCardMod(id, ownerId);
  if (mod.revision !== expectedRevision) throw cardModFailure('P0409');
  const problem = cardModPublishProblem(mod.content);
  if (problem === '字数' && isOfficialCreator(ownerId)) return mod;
  if (problem === '字数') throw cardModFailure(CARD_MOD_TOO_LONG);
  if (problem) throw cardModFailure('MISSING_FIELDS', `请先填写${problem}`);
  return mod;
}

export async function publishCardMod(input: {
  mod: CardMod;
  ownerId: string;
  visibility: CreatorVisibility;
  characterId: string | null;
}): Promise<CardMod> {
  const { mod, ownerId } = input;
  await mutate(ownerId, mod.id, 'publish', mod.revision, {
    visibility: input.visibility,
    character_id: input.characterId,
    facts: cardModFacts(mod.content),
  });
  return getCardMod(mod.id, ownerId);
}

export const deleteCardMod = (id: string, ownerId: string): Promise<void> =>
  mutate(ownerId, id, 'delete', null, {});
