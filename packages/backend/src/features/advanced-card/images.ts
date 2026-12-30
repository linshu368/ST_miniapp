import { createHash } from 'node:crypto';
import { ADVANCED_IMAGE_UNAVAILABLE, type TransferAdvancedImageData } from '@miniapp/shared';
import { downloadRemoteImage, RemoteImageError } from '../../lib/remote-image.js';
import {
  getCreatorCoverAsset,
  hasCreatorCoverAsset,
  storeCreatorCoverBytes,
} from '../creator/covers.js';

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** 内容相同固定得到同一个编号 */
export function hashedUuid(text: string): string {
  const hex = createHash('sha256').update(text).digest('hex');
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** 同一作者的同一链接固定得到同一个编号，重试和两张卡用同一张图都不会存出第二份。 */
export const transferredImageId = (ownerId: string, url: string): string =>
  hashedUuid(`advanced-card-image:${ownerId}:${url}`);

export async function transferCardImage(
  ownerId: string,
  url: string
): Promise<TransferAdvancedImageData & { reused: boolean }> {
  const id = transferredImageId(ownerId, url);
  if (await hasCreatorCoverAsset(id, ownerId)) {
    const asset = await getCreatorCoverAsset(id, ownerId);
    return { asset_id: asset.id, image_url: asset.image_url, reused: true };
  }
  const image = await downloadRemoteImage(url, {
    operation: 'advanced_card.image',
    maxBytes: MAX_IMAGE_BYTES,
  });
  const asset = await storeCreatorCoverBytes(id, ownerId, image.buffer, image.contentType);
  return { asset_id: asset.id, image_url: asset.image_url, reused: false };
}

/** 图片本身的问题（链接失效、格式不对、尺寸超限）归为一类，让作者换图；其余是我们的故障。 */
export function imageFailureReason(error: unknown): string | null {
  if (error instanceof RemoteImageError) return error.failure;
  if (!(error instanceof Error)) return null;
  if (error.message.startsWith('image_plaza_image_')) return 'image_rejected';
  // 连不上对方图床：域名失效、超时、证书错误
  return error.name === 'TimeoutError' || error.message === 'fetch failed' || 'syscall' in error
    ? 'unreachable'
    : null;
}
export const imageUnavailable = (reason: string) =>
  Object.assign(new Error('image unavailable'), { code: ADVANCED_IMAGE_UNAVAILABLE, reason });
