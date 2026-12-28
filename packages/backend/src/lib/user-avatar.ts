import {
  detectImage,
  downloadRemoteImage,
  RemoteImageError,
  type RemoteImage,
  type RemoteImageFailure,
} from './remote-image.js';
import { getSupabaseClient } from './supabase.js';

const AVATAR_BUCKET = 'miniapp-user-avatars';
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export function decodeUploadedAvatar(contentType: string, dataBase64: string): RemoteImage {
  if (!dataBase64 || dataBase64.length > Math.ceil((MAX_AVATAR_BYTES * 4) / 3) + 8) {
    throw new Error('头像文件不能超过 2MB');
  }

  const buffer = Buffer.from(dataBase64, 'base64');
  if (!buffer.length || buffer.length > MAX_AVATAR_BYTES) {
    throw new Error('头像文件不能为空且不能超过 2MB');
  }

  const image = validateImage(buffer);
  if (normalizeContentType(contentType) !== image.contentType) {
    throw new Error('头像文件类型与内容不一致');
  }
  return image;
}

const REMOTE_ERRORS: Record<RemoteImageFailure, string> = {
  url_invalid: '头像链接格式不正确',
  not_https: '头像链接必须使用 HTTPS',
  has_credentials: '头像链接不能包含账号凭据',
  private_host: '头像链接不能指向本机或私有网络',
  too_many_redirects: '头像链接重定向次数过多',
  http_error: '无法下载头像',
  too_large: '头像文件不能超过 2MB',
  unsupported_type: '仅支持 PNG、JPEG 或 WebP 头像',
};

export async function downloadRemoteAvatar(rawUrl: string): Promise<RemoteImage> {
  try {
    return await downloadRemoteImage(rawUrl, {
      operation: 'storage.avatar',
      maxBytes: MAX_AVATAR_BYTES,
    });
  } catch (error) {
    if (!(error instanceof RemoteImageError)) throw error;
    const status = error.status ? `（HTTP ${error.status}）` : '';
    throw new Error(REMOTE_ERRORS[error.failure] + status, { cause: error });
  }
}

export async function storeUserAvatar(userId: string, image: RemoteImage): Promise<string> {
  const objectPath = `${userId}/avatar.${image.extension}`;
  const client = getSupabaseClient();
  const stalePaths = (['jpg', 'png', 'webp'] as const)
    .filter((extension) => extension !== image.extension)
    .map((extension) => `${userId}/avatar.${extension}`);
  await client.storage.from(AVATAR_BUCKET).remove(stalePaths);
  const { error } = await client.storage.from(AVATAR_BUCKET).upload(objectPath, image.buffer, {
    contentType: image.contentType,
    cacheControl: '3600',
    upsert: true,
  });
  if (error) throw new Error(`保存头像失败：${error.message}`, { cause: error });

  const { data } = client.storage.from(AVATAR_BUCKET).getPublicUrl(objectPath);
  return `${data.publicUrl}?v=${Date.now()}`;
}

export async function deleteStoredUserAvatar(userId: string): Promise<void> {
  const paths = (['jpg', 'png', 'webp'] as const).map(
    (extension) => `${userId}/avatar.${extension}`
  );
  const { error } = await getSupabaseClient().storage.from(AVATAR_BUCKET).remove(paths);
  if (error) throw new Error(`删除自定义头像失败：${error.message}`, { cause: error });
}

function validateImage(buffer: Buffer): RemoteImage {
  const image = detectImage(buffer);
  if (!image) throw new Error(REMOTE_ERRORS.unsupported_type);
  return image;
}

function normalizeContentType(value: string): string {
  return value.split(';', 1)[0]?.trim().toLowerCase() ?? '';
}
