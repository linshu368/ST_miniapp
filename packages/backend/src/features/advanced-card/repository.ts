import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  AdvancedCardContentSchema,
  advancedImageAssetId,
  advancedPublishMissingFields,
  type AdvancedCard,
  type AdvancedCardContent,
  type AdvancedImportSource,
  type CreatorVisibility,
} from '@miniapp/shared';
import { callDbFunction, queryRestShapedRows } from '../../lib/db.js';
import { hasCreatorCoverAsset, resolveCreatorCoverUrl } from '../creator/covers.js';
import { assertContentSize } from './convert/index.js';
import { advancedCardShell } from './shell.js';

const TIMEOUT_MS = 8_000;
const failure = (code: string, message: string) => Object.assign(new Error(message), { code });

interface CardRow {
  character_id: string;
  revision: number;
  state: 'draft' | 'ready';
  visibility: CreatorVisibility;
  import_source: AdvancedImportSource;
  content_detail: unknown;
  created_at: string;
  updated_at: string;
}

function imageAssetIds(content: AdvancedCardContent): string[] {
  const { cover, background_desktop, background_mobile } = content.display;
  const ids = [cover, background_desktop, background_mobile].map(advancedImageAssetId);
  return [...new Set(ids.filter((id): id is string => id !== null))];
}

/** 签名失败只少一张图，不能让作者打不开自己的卡。 */
async function imageUrls(content: AdvancedCardContent): Promise<Record<string, string>> {
  const entries = await Promise.all(
    imageAssetIds(content).map(
      async (id) => [id, await resolveCreatorCoverUrl(id).catch(() => null)] as const
    )
  );
  return Object.fromEntries(entries.filter((entry): entry is [string, string] => !!entry[1]));
}

/** 内容里的图片编号是前端传来的：必须都是作者自己的，否则能借它看到别人没公开的图。 */
async function assertImagesOwned(content: AdvancedCardContent, ownerId: string): Promise<void> {
  const ids = imageAssetIds(content);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const owned = await Promise.all(
    ids.map((id) => (uuid.test(id) ? hasCreatorCoverAsset(id, ownerId) : false))
  );
  if (owned.includes(false)) throw failure('P0404', 'image unavailable');
}

export class AdvancedCardRepository {
  async get(id: string, ownerId: string): Promise<AdvancedCard> {
    const rows = await queryRestShapedRows<CardRow>(
      Prisma.sql`select c.character_id, c.revision, c.state, c.visibility, d.import_source,
          d.content_detail, c.created_at, c.updated_at
        from app_core.character_creations c
        join app_core.advanced_card_drafts d on d.character_id = c.character_id
        where c.character_id = ${id}::uuid and c.owner_user_id = ${ownerId}::uuid
          and c.card_format = 'advanced' and c.deleted_at is null`,
      AbortSignal.timeout(TIMEOUT_MS)
    );
    const row = rows[0];
    if (!row) throw failure('P0404', 'card unavailable');
    const content = AdvancedCardContentSchema.parse(row.content_detail);
    return {
      id: row.character_id,
      revision: row.revision,
      state: row.state,
      visibility: row.visibility,
      import_source: row.import_source,
      content,
      image_urls: await imageUrls(content),
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  /** 同一个 id 重复提交返回已有的那张，不覆盖。 */
  async create(input: {
    id: string;
    ownerId: string;
    content: AdvancedCardContent;
    source: AdvancedImportSource;
    raw?: unknown;
    /** 采购批次；只有运营批量导入会带 */
    batch?: string;
  }): Promise<AdvancedCard> {
    await this.write(input.ownerId, input.id, 'create', null, {
      ...(await this.contentPayload(input.content, input.ownerId)),
      import_source: input.source,
      raw_import: input.raw ?? null,
      ...(input.batch ? { purchase_batch: input.batch } : {}),
    });
    return this.get(input.id, input.ownerId);
  }

  async save(input: {
    id: string;
    ownerId: string;
    expectedRevision: number;
    content: AdvancedCardContent;
  }): Promise<AdvancedCard> {
    assertContentSize(input.content);
    await this.write(
      input.ownerId,
      input.id,
      'save',
      input.expectedRevision,
      await this.contentPayload(input.content, input.ownerId)
    );
    return this.get(input.id, input.ownerId);
  }

  /** publish 发布当前草稿；visibility 只切换已发布卡的公开与私密。 */
  async publish(input: {
    id: string;
    ownerId: string;
    action: 'publish' | 'visibility';
    expectedRevision: number;
    visibility: CreatorVisibility;
  }): Promise<AdvancedCard> {
    const current = await this.get(input.id, input.ownerId);
    // 修订号对不上时交给数据库判断是「重复提交」还是「别处已改」
    if (current.revision === input.expectedRevision) {
      const missing = advancedPublishMissingFields(current.content);
      if (missing.length) throw failure('MISSING_FIELDS', '请先完成：' + missing.join('、'));
    }
    await this.write(input.ownerId, input.id, input.action, input.expectedRevision, {
      visibility: input.visibility,
      // 平台没有审核环节，公开直接通过；带上结果是因为大厅按「已通过的修订」展示
      ...(input.visibility === 'public' ? { review: { approved: true, reason: '直接发布' } } : {}),
    });
    return this.get(input.id, input.ownerId);
  }

  async assertOwned(id: string, ownerId: string): Promise<void> {
    const rows = await queryRestShapedRows<{ character_id: string }>(
      Prisma.sql`select character_id from app_core.character_creations
        where character_id = ${id}::uuid and owner_user_id = ${ownerId}::uuid
          and card_format = 'advanced' and deleted_at is null`,
      AbortSignal.timeout(TIMEOUT_MS)
    );
    if (!rows.length) throw failure('P0404', 'card unavailable');
  }

  private async contentPayload(content: AdvancedCardContent, ownerId: string) {
    await assertImagesOwned(content, ownerId);
    return {
      ...advancedCardShell(content),
      cover_asset_id: advancedImageAssetId(content.display.cover),
      content,
      content_hash: createHash('sha256').update(JSON.stringify(content)).digest('hex'),
    };
  }

  private async write(
    ownerId: string,
    id: string,
    action: 'create' | 'save' | 'publish' | 'visibility',
    expectedRevision: number | null,
    payload: Record<string, unknown>
  ): Promise<void> {
    const { error } = await callDbFunction<unknown>(
      Prisma.sql`app_core.mutate_advanced_card(${ownerId}::uuid, ${id}::uuid, ${action}::text,
        ${expectedRevision}::integer, ${JSON.stringify(payload)}::jsonb)`,
      AbortSignal.timeout(TIMEOUT_MS)
    );
    // 数据库报错原文可能带卡的正文片段，只往外传错误码
    if (error) throw failure(error.code ?? 'UNKNOWN', 'advanced card write failed');
  }
}
