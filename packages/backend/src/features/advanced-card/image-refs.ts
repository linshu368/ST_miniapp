/** 内容里的图片引用：换成能打开的地址、确认是作者自己的。卡和 MOD 共用。 */
import { advancedImageAssetId } from '@miniapp/shared';
import { hasCreatorCoverAsset, resolveCreatorCoverUrl } from '../creator/covers.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const assetIds = (refs: string[]): string[] => [
  ...new Set(refs.map(advancedImageAssetId).filter((id): id is string => id !== null)),
];

/** 签名失败只少一张图，不能让作者打不开自己的作品。 */
export async function imageUrlsOf(refs: string[]): Promise<Record<string, string>> {
  const entries = await Promise.all(
    assetIds(refs).map(
      async (id) => [id, await resolveCreatorCoverUrl(id).catch(() => null)] as const
    )
  );
  return Object.fromEntries(entries.filter((entry): entry is [string, string] => !!entry[1]));
}

/** 图片编号是前端传来的：必须都是作者自己的，否则能借它看到别人没公开的图。 */
export async function assertImagesOwned(refs: string[], ownerId: string): Promise<void> {
  const owned = await Promise.all(
    assetIds(refs).map((id) => (UUID.test(id) ? hasCreatorCoverAsset(id, ownerId) : false))
  );
  if (owned.includes(false)) throw Object.assign(new Error('image unavailable'), { code: 'P0404' });
}

/** 图片签不出来只少一张背景，不挡聊天；还没转存的外链照原样用。 */
export async function imageUrlOf(ref: string): Promise<string | null> {
  const id = advancedImageAssetId(ref);
  if (id) return resolveCreatorCoverUrl(id).catch(() => null);
  return ref.startsWith('https://') ? ref : null;
}
