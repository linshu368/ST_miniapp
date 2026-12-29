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
const SIGNED_COVER_THUMB_PATH = '/storage/v1/object/sign/character-covers/thumbs/';
const PUBLIC_CHARACTER_ASSETS_THUMB_PATH = '/storage/v1/object/public/character-assets/thumbs/';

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
  if (url.includes(SIGNED_COVER_THUMB_PATH) || url.includes(SIGNED_RENDER_PATH)) {
    return ageMs > THUMB_SIGNED_AVATAR_MAX_AGE_MS;
  }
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
 * 已全面切换为上传时预生成的静态 WebP 缩略图，不再改写为 Supabase `/render/image/` 计费端点。
 * 保留同名函数以兼容各处调用方，原样返回服务端下发的地址。
 */
export function supabasePublicImageUrl(source: string, _options?: SupabaseImageOptions): string {
  return source;
}

/** 已停用 Supabase 实时多尺寸变换，不再生成 `/render/image/` srcSet。 */
export function supabasePublicImageSrcSet(
  _source: string,
  _widths: readonly number[],
  _ratio: { width: number; height: number },
  _options: Pick<SupabaseImageOptions, 'quality' | 'resize'> = {}
): string | undefined {
  return undefined;
}

/** 公开桶静态缩略图 404 时回退到原图 PNG（仅用于未及时回填的兜底，避免裂图）。 */
export function fallbackOriginalPublicImageUrl(source: string | null | undefined): string | null {
  const trimmed = source?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    const idx = url.pathname.indexOf(PUBLIC_CHARACTER_ASSETS_THUMB_PATH);
    if (idx === -1 || !url.pathname.endsWith('.webp')) return null;
    const relPath = url.pathname.slice(idx + PUBLIC_CHARACTER_ASSETS_THUMB_PATH.length);
    if (!relPath) return null;
    url.pathname = `${url.pathname.slice(0, idx)}${PUBLIC_OBJECT_PATH}character-assets/${relPath.replace(/\.webp$/i, '.png')}`;
    return url.toString();
  } catch {
    return null;
  }
}
