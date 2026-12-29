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
import { getDomainDb } from '../../lib/supabase.js';
import type { CreatorReviewMaterial } from '../generation/tasks/creator-review.js';
import { resolveCreatorCoverUrl } from './covers.js';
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
const SUMMARY_COLUMNS =
  'character_id,owner_user_id,name:draft->>name,description:draft->>description,tags:draft->tags,cover_asset_id,state,visibility,review_status,review_message,revision,submitted_revision,published_revision,approved_revision,card_format,created_at,updated_at';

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
async function summary(row: SummaryRow): Promise<CreatorCharacterSummary> {
  return {
    id: row.character_id,
    owner_user_id: row.owner_user_id,
    name: row.name,
    description: row.description,
    tags: row.tags,
    cover_asset_id: row.cover_asset_id,
    cover_url: row.cover_asset_id ? await resolveCreatorCoverUrl(row.cover_asset_id) : null,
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
  return {
    ...(await summary({
      ...row,
      name: draft.name,
      description: draft.description,
      tags: draft.tags,
    })),
    draft,
  };
}

export class CreatorCharacterRepository {
  private get db() {
    return getDomainDb('app_core');
  }
  async list(ownerId: string): Promise<CreatorCharacterSummary[]> {
    const { data, error } = await this.db
      .from('character_creations')
      .select(SUMMARY_COLUMNS)
      .eq('owner_user_id', ownerId)
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
      .limit(200)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw error;
    return Promise.all(((data ?? []) as unknown as SummaryRow[]).map(summary));
  }
  async get(id: string, ownerId?: string): Promise<CreatorCharacter> {
    let query = this.db
      .from('character_creations')
      .select('*')
      .eq('character_id', id)
      .is('deleted_at', null);
    if (ownerId) query = query.eq('owner_user_id', ownerId);
    const { data, error } = await query.abortSignal(AbortSignal.timeout(TIMEOUT_MS)).maybeSingle();
    if (error) throw error;
    if (!data) throw Object.assign(new Error('角色不存在'), { code: 'P0404' });
    return detail(data as CreationRow);
  }
  /** Keep audit material server-only and pinned to the exact draft revision being published. */
  async getReviewMaterial(
    id: string,
    ownerId: string,
    expectedRevision: number
  ): Promise<CreatorReviewMaterial> {
    const { data, error } = await this.db
      .from('character_creations')
      .select('revision,draft,draft_runtime')
      .eq('character_id', id)
      .eq('owner_user_id', ownerId)
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS))
      .maybeSingle();
    if (error) throw error;
    if (!data) throw Object.assign(new Error('角色不存在'), { code: 'P0404' });
    const row = data as { revision: number; draft: unknown; draft_runtime: unknown };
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
    const { error } = await this.db
      .rpc('mutate_creator_character', {
        p_user_id: ownerId,
        p_character_id: id,
        p_action: 'delete',
        p_expected_revision: null,
        p_payload: {},
      })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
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
    const { data, error } = await this.db
      .rpc('mutate_creator_character', {
        p_user_id: input.ownerId,
        p_character_id: input.id,
        p_action: input.action,
        p_expected_revision: input.expectedRevision ?? null,
        p_payload: payload,
      })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
    if (error) throw error;
    return detail(data as CreationRow);
  }
}
