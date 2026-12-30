import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  ADVANCED_COVER_USED,
  advancedImageAssetId,
  advancedPublishMissingFields,
  type AdminImportAdvancedCardData,
  type AdminImportAdvancedCardRequest,
  type AdvancedCard,
  type AdvancedCardContent,
} from '@miniapp/shared';
import { queryRestShapedRows } from '../../lib/db.js';
import { compressCover } from '../../lib/image-thumbnail.js';
import { hasCreatorCoverAsset, storeCreatorCoverBytes } from '../creator/covers.js';
import { convertCard, storableJson } from './convert/index.js';
import { hashedUuid, transferCardImage } from './images.js';
import { AdvancedCardRepository } from './repository.js';

const failure = (code: string, message: string) => Object.assign(new Error(message), { code });
const IMAGE_SLOTS = ['cover', 'background_desktop', 'background_mobile'] as const;

/**
 * 导入一张买来的卡。走的是和用户一键导入同一套转换，多做三件事：记批次、补封面、按需直接公开。
 * 同一份文件重复导入得到同一张卡，不改已有内容，所以中途断了可以整批重跑。
 */
export async function importPurchasedCard(
  input: AdminImportAdvancedCardRequest
): Promise<AdminImportAdvancedCardData> {
  const { owner_user_id: ownerId, batch } = input;
  const raw = storableJson(input.raw) as Record<string, unknown>;
  const id = hashedUuid(`purchased-card:${ownerId}:${JSON.stringify(raw)}`);
  const repo = new AdvancedCardRepository();
  const converted = convertCard(raw);
  const existing = await findCard(repo, id, ownerId);
  let card = existing;
  let coverUsed = false;
  if (!card) {
    await assertUserExists(ownerId);
    const display = await storeOwnImages(converted.content.display, ownerId);
    if (!advancedImageAssetId(display.cover)) {
      display.cover = `asset:${await storeCover(id, ownerId, Buffer.from(input.cover_base64, 'base64'))}`;
      coverUsed = true;
    }
    const content = { ...converted.content, display };
    card = await repo.create({ id, ownerId, content, source: converted.source, raw, batch });
  }
  const missing = advancedPublishMissingFields(card.content);
  if (input.publish && !missing.length && !isPublic(card))
    card = await repo.publish({
      id,
      ownerId,
      action: 'publish',
      expectedRevision: card.revision,
      visibility: 'public',
    });
  return {
    id,
    source: card.import_source,
    created: !existing,
    public: isPublic(card),
    cover_used: coverUsed,
    missing,
    notes: converted.notes,
  };
}

const isPublic = (card: AdvancedCard) => card.state === 'ready' && card.visibility === 'public';

async function findCard(repo: AdvancedCardRepository, id: string, ownerId: string) {
  try {
    return await repo.get(id, ownerId);
  } catch (error) {
    if ((error as { code?: unknown }).code === 'P0404') return null;
    throw error;
  }
}

async function assertUserExists(id: string): Promise<void> {
  const rows = await queryRestShapedRows<{ id: string }>(
    Prisma.sql`select id from app_core.users where id = ${id}::uuid`,
    AbortSignal.timeout(5_000)
  );
  if (!rows.length) throw failure('OWNER_NOT_FOUND', 'card owner not found');
}

/** 文件里带的图片链接先存到我们这里；取不到的原样留着，和用户自己导入时一样 */
async function storeOwnImages(display: AdvancedCardContent['display'], ownerId: string) {
  const stored = { ...display };
  for (const slot of IMAGE_SLOTS) {
    if (!display[slot] || advancedImageAssetId(display[slot])) continue;
    const image = await transferCardImage(ownerId, display[slot]).catch(() => null);
    if (image) stored[slot] = `asset:${image.asset_id}`;
  }
  return stored;
}

/** 编号只看图片内容、不分作者：换一个号上架下一批，也认得出这张图用过了 */
async function storeCover(cardId: string, ownerId: string, original: Buffer): Promise<string> {
  const id = hashedUuid(`purchased-cover:${createHash('sha256').update(original).digest('hex')}`);
  const taken = await queryRestShapedRows<{ id: string }>(
    Prisma.sql`select a.id from app_core.character_cover_assets a
      where a.id = ${id}::uuid and (a.owner_user_id <> ${ownerId}::uuid or exists (
        select 1 from app_core.character_creations c
        where c.cover_asset_id = a.id and c.character_id <> ${cardId}::uuid))`,
    AbortSignal.timeout(5_000)
  );
  if (taken.length) throw failure(ADVANCED_COVER_USED, 'cover already used');
  if (!(await hasCreatorCoverAsset(id, ownerId)))
    await storeCreatorCoverBytes(id, ownerId, await compressCover(original));
  return id;
}
