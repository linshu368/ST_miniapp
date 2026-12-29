import {
  advancedImageAssetId,
  type AdvancedCard,
  type AdvancedCardContent,
  type AdvancedImportNote,
  type CreatorCoverData,
} from '@miniapp/shared';
import {
  importAdvancedCard,
  saveAdvancedCard,
  transferAdvancedImage,
} from '@/lib/api/advanced-cards';
import { apiClient } from '@/lib/api/client';
import { readCardFile } from '@/lib/advanced-card/read-card-file';
import { prepareCoverImage } from '@/lib/utils/cover-image';
import { createUuid } from '@/lib/uuid';

export type ImportStage = 'reading' | 'importing' | 'images';
export interface ImportResult {
  card: AdvancedCard;
  notes: AdvancedImportNote[];
  /** 没能存下来的图片张数；卡照常可用，进编辑页可以换 */
  failedImages: number;
}

const IMAGE_SLOTS = ['cover', 'background_desktop', 'background_mobile'] as const;
const CONCURRENCY = 3;

/** 选文件 → 建卡 → 把外链图片存到我们这里。建卡成功后，图片再怎么失败都不算导入失败。 */
export async function importCardFile(
  id: string,
  file: File,
  onStage: (stage: ImportStage) => void
): Promise<ImportResult> {
  onStage('reading');
  const { raw, cover } = await readCardFile(file);
  onStage('importing');
  const { card, notes } = await importAdvancedCard(id, raw);
  // 断网重试时这张卡可能已经存好图片，只补还缺的
  const { display, failed, total } = await storeImages(card, cover, () => onStage('images'));
  if (!display) return { card, notes, failedImages: failed };
  const content: AdvancedCardContent = { ...card.content, display };
  return saveAdvancedCard(id, card.revision, content).then(
    (saved) => ({ card: saved.card, notes, failedImages: failed }),
    () => ({ card, notes, failedImages: total })
  );
}

async function storeImages(card: AdvancedCard, coverFile: File | null, onStart: () => void) {
  const display = { ...card.content.display };
  const links = [
    ...new Set(
      IMAGE_SLOTS.map((slot) => display[slot]).filter((ref) => ref && !advancedImageAssetId(ref))
    ),
  ];
  const uploadCover = coverFile !== null && !display.cover;
  if (!links.length && !uploadCover) return { display: null, failed: 0, total: 0 };
  onStart();
  const stored = new Map<string, string>();
  let failed = 0;
  const run = async (task: () => Promise<void>) => {
    try {
      await task();
    } catch {
      failed += 1;
    }
  };
  const tasks = links.map((url) => async () => {
    const { asset_id } = await transferAdvancedImage(card.id, url);
    stored.set(url, `asset:${asset_id}`);
  });
  if (uploadCover)
    tasks.push(async () => {
      display.cover = `asset:${await uploadCardCover(coverFile)}`;
    });
  const queue = [...tasks];
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (let task = queue.shift(); task; task = queue.shift()) await run(task);
    })
  );
  for (const slot of IMAGE_SLOTS) display[slot] = stored.get(display[slot]) ?? display[slot];
  return { display: failed < tasks.length ? display : null, failed, total: tasks.length };
}

async function uploadCardCover(file: File): Promise<string> {
  const payload = await prepareCoverImage(file);
  const { asset } = await apiClient<CreatorCoverData>('/api/creator/covers', {
    method: 'POST',
    body: JSON.stringify({ id: createUuid(), source: 'upload', ...payload }),
    timeoutMs: 60_000,
    idempotent: true,
  });
  return asset.id;
}
