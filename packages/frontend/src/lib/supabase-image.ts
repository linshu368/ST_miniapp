export interface SupabaseImageOptions {
  width: number;
  height: number;
  quality?: number;
  resize?: 'cover' | 'contain' | 'fill';
}

const PUBLIC_OBJECT_PATH = '/storage/v1/object/public/';
const PUBLIC_RENDER_PATH = '/storage/v1/render/image/public/';
const SIGNED_OBJECT_PATH = '/storage/v1/object/sign/';
const SIGNED_RENDER_PATH = '/storage/v1/render/image/sign/';

/** 旧版 60 分钟原图签名 URL 的前端保守安全窗口（45 分钟）。 */
export const LEGACY_SIGNED_AVATAR_MAX_AGE_MS = 45 * 60_000;
/** 新版 24 小时大厅缩略图签名 URL（后端缓存 12h，剩余寿命 >= 12h）的前端安全窗口（6 小时）。 */
export const THUMB_SIGNED_AVATAR_MAX_AGE_MS = 6 * 60 * 60_000;

export type CoverUrlKind = 'public' | 'signed' | 'other' | 'none';

export function isSignedSupabaseImageUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return url.includes(SIGNED_OBJECT_PATH) || url.includes(SIGNED_RENDER_PATH);
}

/** 按签名 URL 类型判断是否超出前端安全窗口，避免复用过期签名向 Storage 发必 400 请求。 */
export function isExpiredSignedAvatarUrl(url: string | null | undefined, ageMs: number): boolean {
  if (!url || !Number.isFinite(ageMs) || ageMs < 0) return false;
  if (url.includes(SIGNED_RENDER_PATH)) return ageMs > THUMB_SIGNED_AVATAR_MAX_AGE_MS;
  if (url.includes(SIGNED_OBJECT_PATH)) return ageMs > LEGACY_SIGNED_AVATAR_MAX_AGE_MS;
  return false;
}

export function classifyCoverUrlKind(url: string | null | undefined): CoverUrlKind {
  const trimmed = url?.trim();
  if (!trimmed) return 'none';
  if (trimmed.includes(PUBLIC_OBJECT_PATH) || trimmed.includes(PUBLIC_RENDER_PATH)) return 'public';
  if (isSignedSupabaseImageUrl(trimmed)) return 'signed';
  return 'other';
}

/**
 * Supabase public Storage 图片直接走其边缘 transformation URL，避免经过 Next 图片代理。
 * 非 Supabase public URL 原样返回，上传端或外部 CDN 的地址不会被错误改写。
 */
export function supabasePublicImageUrl(
  source: string,
  { width, height, quality = 68, resize = 'cover' }: SupabaseImageOptions
): string {
  try {
    const url = new URL(source);
    if (url.pathname.includes(PUBLIC_OBJECT_PATH)) {
      url.pathname = url.pathname.replace(PUBLIC_OBJECT_PATH, PUBLIC_RENDER_PATH);
    } else if (!url.pathname.includes(PUBLIC_RENDER_PATH)) {
      return source;
    }
    url.searchParams.set('width', String(width));
    url.searchParams.set('height', String(height));
    url.searchParams.set('resize', resize);
    url.searchParams.set('quality', String(quality));
    return url.toString();
  } catch {
    return source;
  }
}

/** 固定少量规格让浏览器选尺寸，同时避免制造过多 CDN cache key。 */
export function supabasePublicImageSrcSet(
  source: string,
  widths: readonly number[],
  ratio: { width: number; height: number },
  options: Pick<SupabaseImageOptions, 'quality' | 'resize'> = {}
): string | undefined {
  const candidates = widths.map((width) => {
    const transformed = supabasePublicImageUrl(source, {
      ...options,
      width,
      height: Math.round((width * ratio.height) / ratio.width),
    });
    return transformed === source ? null : `${transformed} ${width}w`;
  });
  return candidates.every((candidate) => candidate === null)
    ? undefined
    : candidates.filter((candidate): candidate is string => candidate !== null).join(', ');
}
