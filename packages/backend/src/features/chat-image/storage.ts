/**
 * 对话生图的私有桶。图是私密对话的画面，只发限时签名地址，不照语音用公开桶。
 *
 * 同一张图的签名地址在半个有效期内保持不变，浏览器才能用上缓存；
 * 发出去的地址至少还剩半个有效期，聊天页开很久也不会突然看不到图。
 */
import type { Buffer } from 'node:buffer';
import { getSupabaseClient } from '../../lib/supabase.js';
import { untilAborted } from '../../lib/abort.js';
import type { PlazaMimeType } from '../image-plaza/storage.js';

const BUCKET = 'chat-reply-images';
const URL_TTL_SECONDS = 6 * 60 * 60;
const REUSE_MS = (URL_TTL_SECONDS * 1000) / 2;
const MAX_CACHED_URLS = 10_000;
const STORAGE_TIMEOUT_MS = 15_000;

const signedUrls = new Map<string, { url: string; reuseUntil: number }>();
const bucket = () => getSupabaseClient().storage.from(BUCKET);
const timeout = () => AbortSignal.timeout(STORAGE_TIMEOUT_MS);

export async function storeChatImage(input: {
  userId: string;
  imageId: string;
  bytes: Buffer;
  mimeType: PlazaMimeType;
}): Promise<string> {
  const path = `${input.userId}/${input.imageId}.${input.mimeType.split('/')[1]}`;
  const { error } = await untilAborted(
    bucket().upload(path, input.bytes, {
      contentType: input.mimeType,
      cacheControl: '31536000',
      upsert: true,
    }),
    timeout()
  );
  if (error) throw new Error('chat_image_upload_failed', { cause: error });
  return path;
}

export async function deleteChatImage(path: string): Promise<void> {
  const { error } = await untilAborted(bucket().remove([path]), timeout());
  if (error) throw new Error('chat_image_delete_failed', { cause: error });
}

/** 一次签一批；某张签不出来就不在结果里，由前端下次再取，不拖垮整页。 */
export async function signChatImages(paths: string[]): Promise<Map<string, string>> {
  const now = Date.now();
  const result = new Map<string, string>();
  const missing: string[] = [];
  for (const path of new Set(paths)) {
    const cached = signedUrls.get(path);
    if (cached && cached.reuseUntil > now) result.set(path, cached.url);
    else missing.push(path);
  }
  if (missing.length === 0) return result;
  const { data, error } = await untilAborted(
    bucket().createSignedUrls(missing, URL_TTL_SECONDS),
    timeout()
  );
  if (error) throw new Error('chat_image_sign_failed', { cause: error });
  for (const item of data) {
    if (!item.path || !item.signedUrl) continue;
    result.set(item.path, item.signedUrl);
    signedUrls.delete(item.path);
    signedUrls.set(item.path, { url: item.signedUrl, reuseUntil: now + REUSE_MS });
  }
  while (signedUrls.size > MAX_CACHED_URLS) {
    const oldest = signedUrls.keys().next();
    if (oldest.done) break;
    signedUrls.delete(oldest.value);
  }
  return result;
}
