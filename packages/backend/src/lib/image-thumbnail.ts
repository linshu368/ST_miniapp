import { Buffer } from 'node:buffer';
import sharp from 'sharp';

/** 8192×8192 像素上限，防止异常大图在解码阶段放大内存占用。 */
const MAX_INPUT_PIXELS = 8192 * 8192;

export const COVER_THUMB_SPEC = {
  width: 360,
  height: 480,
  quality: 72,
} as const;

export const PLAZA_FEED_THUMB_SPEC = {
  width: 720,
  quality: 75,
} as const;

export interface GeneratedThumbnail {
  bytes: Buffer;
  mimeType: 'image/webp';
  width: number;
  height: number;
}

/** 和用户自己传封面时的处理一致（前端 prepareCoverImage）：长边 1024，转 JPEG，透明处垫白 */
export async function compressCover(bytes: Buffer): Promise<Buffer> {
  return sharp(bytes, { failOn: 'none', limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#fff' })
    .jpeg({ quality: 90 })
    .toBuffer();
}

export async function generateCoverThumbnail(bytes: Buffer): Promise<GeneratedThumbnail> {
  const { data, info } = await sharp(bytes, {
    failOn: 'none',
    limitInputPixels: MAX_INPUT_PIXELS,
  })
    .rotate()
    .resize(COVER_THUMB_SPEC.width, COVER_THUMB_SPEC.height, {
      fit: 'cover',
      position: 'top',
    })
    .webp({ quality: COVER_THUMB_SPEC.quality })
    .toBuffer({ resolveWithObject: true });

  return {
    bytes: data,
    mimeType: 'image/webp',
    width: info.width,
    height: info.height,
  };
}

export async function generatePlazaFeedThumbnail(bytes: Buffer): Promise<GeneratedThumbnail> {
  const { data, info } = await sharp(bytes, {
    failOn: 'none',
    limitInputPixels: MAX_INPUT_PIXELS,
  })
    .rotate()
    .resize({
      width: PLAZA_FEED_THUMB_SPEC.width,
      withoutEnlargement: true,
    })
    .webp({ quality: PLAZA_FEED_THUMB_SPEC.quality })
    .toBuffer({ resolveWithObject: true });

  return {
    bytes: data,
    mimeType: 'image/webp',
    width: info.width,
    height: info.height,
  };
}

function stripExtension(storagePath: string): string {
  return storagePath.replace(/\.[^./]+$/, '');
}

/** 将原始对象路径映射为同桶 `thumbs/` 下的静态 WebP 缩略图路径。 */
export function toStaticThumbPath(storagePath: string): string {
  const normalized = storagePath.replace(/^\/+/, '');
  if (normalized.startsWith('thumbs/') && normalized.endsWith('.webp')) {
    return normalized;
  }
  return `thumbs/${stripExtension(normalized)}.webp`;
}

/**
 * 将公开桶 `character-assets`（或指定桶）的原图 URL 改写为静态缩略图 URL。
 * 非目标公开桶、非图片或已是 `thumbs/` 的地址原样返回。
 */
export function toPublicBucketThumbUrl(source: string, bucket = 'character-assets'): string {
  const trimmed = source.trim();
  if (!trimmed) return trimmed;
  const prefix = `/storage/v1/object/public/${bucket}/`;
  try {
    const url = new URL(trimmed);
    const idx = url.pathname.indexOf(prefix);
    if (idx === -1) return trimmed;
    const relPath = url.pathname.slice(idx + prefix.length);
    if (!relPath || relPath.startsWith('thumbs/')) return trimmed;
    if (!/\.(?:png|jpe?g|webp)$/i.test(relPath)) return trimmed;
    url.pathname = `${url.pathname.slice(0, idx)}${prefix}${toStaticThumbPath(relPath)}`;
    return url.toString();
  } catch {
    return trimmed;
  }
}
