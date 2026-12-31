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
import { officialCreatorId } from '../creator/official.js';
import { convertCard, storableJson } from './convert/index.js';
import { hashedUuid, imageUnavailable, transferCardImage } from './images.js';
import { AdvancedCardRepository } from './repository.js';

const failure = (code: string, message: string) => Object.assign(new Error(message), { code });
const IMAGE_SLOTS = ['cover', 'background_desktop', 'background_mobile'] as const;

/**
 * 导入一张买来的卡。走的是和用户一键导入同一套转换，多做几件事：由官方发布、记批次、补封面、按需直接公开。
 * 同一份文件重复导入得到同一张卡，不改已有内容，所以中途断了可以整批重跑。
 */
export async function importPurchasedCard(
  input: AdminImportAdvancedCardRequest
): Promise<AdminImportAdvancedCardData> {
  const ownerId = officialCreatorId();
  const raw = storableJson(input.raw) as Record<string, unknown>;
  const id = hashedUuid(`purchased-card:${ownerId}:${JSON.stringify(raw)}`);
  const repo = new AdvancedCardRepository();
  const converted = convertCard(raw);
  const existing = await findCard(repo, id, ownerId);
  let card = existing;
  let coverUsed = false;
  if (!card) {
    const display = await storeOwnImages(converted.content.display, ownerId);
    if (!advancedImageAssetId(display.cover)) {
      if (!input.cover_base64) throw imageUnavailable('cover');
      display.cover = `asset:${await storeCover(id, ownerId, Buffer.from(input.cover_base64, 'base64'))}`;
      coverUsed = true;
    }
    const content = { ...converted.content, display };
    card = await repo.create({
      id,
      ownerId,
      content,
      source: converted.source,
      raw,
      batch: input.batch,
    });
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

/** 文件里带的图片链接先存到我们这里；取不到的原样留着，和用户自己导入时一样 */
async function storeOwnImages(display: AdvancedCardContent['display'], ownerId: string) {
  const stored = { ...display };
  for (const slot of IMAGE_SLOTS) {
    if (!display[slot] || advancedImageAssetId(display[slot])) continue;
    const store = () => transferCardImage(ownerId, display[slot]);
    // 对方图床偶尔断一下，再取一次
    const image = await store()
      .catch(store)
      .catch(() => null);
    if (image) stored[slot] = `asset:${image.asset_id}`;
  }
  return stored;
}

/** 编号由图片内容决定，下一批再拿到同一张图也认得出来 */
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
