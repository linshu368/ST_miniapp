import { Prisma } from '@prisma/client';
import {
  checkStatusBarTemplate,
  CharacterDraftSchema,
  CREATOR_REVIEW_UNAVAILABLE_CODE,
  type CreatorAiReviewResult,
  composeCharacterSystemPrompt,
  emptyCharacterDraft,
  type CardFormat,
  type CharacterDraft,
  type CreatorCharacter,
  type CreatorCharacterSummary,
  type CreatorReviewStatus,
  type CreatorVisibility,
} from '@miniapp/shared';
import { callDbFunction, queryRestShapedRows } from '../../lib/db.js';
import type { CreatorReviewMaterial } from '../generation/tasks/creator-review.js';
import { resolveCreatorCoverUrl, resolveCreatorCoverUrls } from './covers.js';
import { resolveCreatorPresets } from './preset-catalog.js';

const TIMEOUT_MS = 8_000;
interface CreationRow {
  character_id: string;
  owner_user_id: string;
  draft: unknown;
  cover_asset_id: string | null;
  state: 'draft' | 'ready';
  visibility: CreatorVisibility;
  review_status: CreatorReviewStatus;
  review_message: string | null;
  revision: number;
  submitted_revision: number | null;
  published_revision: number | null;
  approved_revision: number | null;
  card_format: CardFormat;
  created_at: string;
  updated_at: string;
}
interface SummaryRow extends Omit<CreationRow, 'draft'> {
  name: string;
  description: string;
  tags: string[];
}

export async function creatorRuntime(draft: CharacterDraft) {
  const selected = await resolveCreatorPresets(draft.selectedPresetIds);
  return {
    name: draft.name,
    description: draft.description,
    first_mes: draft.opening,
    system_prompt: composeCharacterSystemPrompt(draft, selected),
    // 只有通过语义校验的状态栏才进运行内容；发布时 SQL 把它写到卡上（null 表示卡上没有状态栏）。
    status_bar:
      draft.statusBar && checkStatusBarTemplate(draft.statusBar).length === 0
        ? draft.statusBar
        : null,
    // 恒带这个键（没写为 null）：作者本人读卡时 runtime||draft_runtime，草稿删掉要能盖住已发布的那份。
    reply_guide: draft.replyGuide?.trim() || null,
  };
}
function buildSummary(row: SummaryRow, coverUrl: string | null): CreatorCharacterSummary {
  return {
    id: row.character_id,
    owner_user_id: row.owner_user_id,
    name: row.name,
    description: row.description,
    tags: row.tags,
    cover_asset_id: row.cover_asset_id,
    cover_url: coverUrl,
    state: row.state,
    visibility: row.visibility,
    review_status: row.review_status,
    review_message: row.review_message,
    revision: row.revision,
    submitted_revision: row.submitted_revision,
    published_revision: row.published_revision,
    approved_revision: row.approved_revision,
    card_format: row.card_format,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
async function detail(row: CreationRow): Promise<CreatorCharacter> {
  const draft = CharacterDraftSchema.parse(row.draft);
  const coverUrl = row.cover_asset_id ? await resolveCreatorCoverUrl(row.cover_asset_id) : null;
  return {
    ...buildSummary(
      {
        ...row,
        name: draft.name,
        description: draft.description,
        tags: draft.tags,
      },
      coverUrl
    ),
    draft,
  };
}

export class CreatorCharacterRepository {
  async list(ownerId: string): Promise<CreatorCharacterSummary[]> {
    const rows = await queryRestShapedRows<SummaryRow>(
      Prisma.sql`select
        character_id,
        owner_user_id,
        draft->>'name' as name,
        draft->>'description' as description,
        draft->'tags' as tags,
        cover_asset_id,
        state,
        visibility,
        review_status,
        review_message,
        revision,
        submitted_revision,
        published_revision,
        approved_revision,
        card_format,
        created_at,
        updated_at
      from app_core.character_creations
      where owner_user_id = ${ownerId}::uuid and deleted_at is null
      order by updated_at desc
      limit 200`,
      AbortSignal.timeout(TIMEOUT_MS)
    );
    const assetIds = rows
      .map((row) => row.cover_asset_id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);
    const coverMap = assetIds.length > 0 ? await resolveCreatorCoverUrls(assetIds) : new Map();
    return rows.map((row) =>
      buildSummary(row, row.cover_asset_id ? (coverMap.get(row.cover_asset_id) ?? null) : null)
    );
  }
  async get(id: string, ownerId?: string): Promise<CreatorCharacter> {
    const ownerFilter = ownerId ? Prisma.sql`and owner_user_id = ${ownerId}::uuid` : Prisma.empty;
    const rows = await queryRestShapedRows<CreationRow>(
      Prisma.sql`select
        character_id,
        owner_user_id,
        draft,
        cover_asset_id,
        state,
        visibility,
        review_status,
        review_message,
        revision,
        submitted_revision,
        published_revision,
        approved_revision,
        card_format,
        created_at,
        updated_at
      from app_core.character_creations
      where character_id = ${id}::uuid and deleted_at is null ${ownerFilter}
      limit 1`,
      AbortSignal.timeout(TIMEOUT_MS)
    );
    const row = rows[0];
    if (!row) throw Object.assign(new Error('角色不存在'), { code: 'P0404' });
    return detail(row);
  }
  /** Keep audit material server-only and pinned to the exact draft revision being published. */
  async getReviewMaterial(
    id: string,
    ownerId: string,
    expectedRevision: number
  ): Promise<CreatorReviewMaterial> {
    const rows = await queryRestShapedRows<{
      revision: number;
      draft: unknown;
      draft_runtime: unknown;
    }>(
      Prisma.sql`select revision, draft, draft_runtime
      from app_core.character_creations
      where character_id = ${id}::uuid and owner_user_id = ${ownerId}::uuid
      limit 1`,
      AbortSignal.timeout(TIMEOUT_MS)
    );
    const row = rows[0];
    if (!row) throw Object.assign(new Error('角色不存在'), { code: 'P0404' });
    if (row.revision !== expectedRevision)
      throw Object.assign(new Error('角色版本已变化'), { code: 'P0409' });
    const runtime = row.draft_runtime;
    const draft = CharacterDraftSchema.safeParse(row.draft);
    if (!draft.success || !runtime || typeof runtime !== 'object' || Array.isArray(runtime))
      throw Object.assign(new Error('Saved review material unavailable'), {
        code: CREATOR_REVIEW_UNAVAILABLE_CODE,
        failure: 'material_unavailable',
      });
    const fields = runtime as Record<string, unknown>;
    if (
      typeof fields.name !== 'string' ||
      typeof fields.description !== 'string' ||
      typeof fields.first_mes !== 'string' ||
      typeof fields.system_prompt !== 'string'
    )
      throw Object.assign(new Error('Saved review material unavailable'), {
        code: CREATOR_REVIEW_UNAVAILABLE_CODE,
        failure: 'material_unavailable',
      });
    return {
      name: fields.name,
      description: fields.description,
      opening: fields.first_mes,
      tags: draft.data.tags,
      systemPrompt: fields.system_prompt,
      ...(typeof fields.reply_guide === 'string' && fields.reply_guide.trim()
        ? { replyGuide: fields.reply_guide }
        : {}),
    };
  }
  /** Soft delete through the same locked RPC as every other owner write; repeats are no-ops. */
  async remove(id: string, ownerId: string): Promise<void> {
    const { error } = await callDbFunction<CreationRow>(
      Prisma.sql`app_core.mutate_creator_character(
        ${ownerId}::uuid,
        ${id}::uuid,
        ${'delete'}::text,
        ${null}::integer,
        ${JSON.stringify({})}::jsonb
      )`,
      AbortSignal.timeout(TIMEOUT_MS)
    );
    if (error) throw error;
  }
  async mutate(input: {
    ownerId: string;
    id: string;
    action: 'create' | 'save' | 'publish' | 'visibility';
    expectedRevision?: number;
    draft?: CharacterDraft;
    coverAssetId?: string | null;
    visibility?: CreatorVisibility;
    /** Server-produced only; public request schemas reject any client review fields. */
    review?: CreatorAiReviewResult;
  }): Promise<CreatorCharacter> {
    const draft = input.draft ?? emptyCharacterDraft();
    const payload =
      input.action === 'create' || input.action === 'save'
        ? {
            draft,
            runtime: await creatorRuntime(draft),
            cover_asset_id: input.coverAssetId ?? null,
          }
        : { visibility: input.visibility, ...(input.review ? { review: input.review } : {}) };
    const { data, error } = await callDbFunction<CreationRow>(
      Prisma.sql`app_core.mutate_creator_character(
        ${input.ownerId}::uuid,
        ${input.id}::uuid,
        ${input.action}::text,
        ${input.expectedRevision ?? null}::integer,
        ${JSON.stringify(payload)}::jsonb
      )`,
      AbortSignal.timeout(TIMEOUT_MS)
    );
    if (error) throw error;
    if (!data) throw new Error('Creator mutation returned empty row');
    return detail(data);
  }
}
