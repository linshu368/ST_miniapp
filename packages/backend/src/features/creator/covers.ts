import type { FastifyBaseLogger } from 'fastify';
import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { Prisma } from '@prisma/client';
import type { CreatorCoverAsset, CreatorCoverRequest } from '@miniapp/shared';
import { queryRestShapedRows } from '../../lib/db.js';
import { generateCoverThumbnail, toStaticThumbPath } from '../../lib/image-thumbnail.js';
import { createLogger } from '../../lib/logger.js';
import { getDomainDb, getSupabaseClient } from '../../lib/supabase.js';
import { downloadPlazaImage, validatePlazaImage } from '../image-plaza/storage.js';

const log = createLogger('creator-covers').sys;
const BUCKET = 'character-covers';
const SELECT = 'id,owner_user_id,storage_path,width,height';
/** 详情/草稿原图签名（60 分钟有效期，进程内缓存 30 分钟，保证下发剩余寿命 >= 30 分钟）。 */
const ORIGINAL_COVER_TTL_SECONDS = 60 * 60;
const ORIGINAL_COVER_CACHE_MS = 30 * 60_000;
/** 公开大厅封面静态缩略图签名（24 小时有效期，进程内缓存 12 小时，保证下发剩余寿命 >= 12 小时）。 */
const PUBLIC_COVER_TTL_SECONDS = 24 * 60 * 60;
const PUBLIC_COVER_CACHE_MS = 12 * 60 * 60_000;
const PUBLIC_COVER_BATCH_CHUNK_SIZE = 100;
const CACHE_MAX_ENTRIES = 2000;

const originalSigned = new Map<string, { url: string; expires: number }>();
const publicThumbSigned = new Map<string, { url: string; expires: number }>();

export function clearCreatorCoverCache(): void {
  originalSigned.clear();
  publicThumbSigned.clear();
}

function bounded<T>(promise: PromiseLike<T>, milliseconds = 30_000): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    Promise.resolve(promise),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('creator_cover_timeout')), milliseconds);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function findAsset(id: string): Promise<{
  id: string;
  owner_user_id: string;
  storage_path: string;
  width: number;
  height: number;
} | null> {
  try {
    const rows = await queryRestShapedRows<{
      id: string;
      owner_user_id: string;
      storage_path: string;
      width: number;
      height: number;
    }>(
      Prisma.sql`select ${Prisma.raw(SELECT)} from app_core.character_cover_assets where id = ${id}::uuid limit 1`,
      AbortSignal.timeout(5_000)
    );
    return rows[0] ?? null;
  } catch (error) {
    throw new Error('creator_cover_read_failed', { cause: error });
  }
}

export async function hasCreatorCoverAsset(assetId: string, userId: string): Promise<boolean> {
  return (await findAsset(assetId))?.owner_user_id === userId;
}

export async function assertCreatorCoverAssetOwned(assetId: string, userId: string): Promise<void> {
  const asset = await findAsset(assetId);
  if (!asset || asset.owner_user_id !== userId) throw new Error('creator_cover_not_found');
}

function writeCache(
  cache: Map<string, { url: string; expires: number }>,
  assetId: string,
  url: string,
  ttlMs: number
) {
  cache.delete(assetId);
  while (cache.size >= CACHE_MAX_ENTRIES) {
    const key = cache.keys().next().value;
    if (!key) break;
    cache.delete(key);
  }
  cache.set(assetId, { url, expires: Date.now() + ttlMs });
}

/** Asset IDs must come from the already authorized page of public characters. */
export async function resolvePublicCreatorCoverUrls(assetIds: string[], reqLog: FastifyBaseLogger) {
  const urls = new Map<string, string>();
  const misses: string[] = [];
  const now = Date.now();
  for (const id of new Set(assetIds)) {
    const hit = publicThumbSigned.get(id);
    if (hit && hit.expires > now) urls.set(id, hit.url);
    else if (/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)) misses.push(id);
  }
  if (!misses.length) return urls;
  try {
    // 大厅头卡与推荐热路径：封面路径查询直连 Postgres；静态缩略图走批量 createSignedUrls，不触发 Image Transformations。
    const assets = await queryRestShapedRows<{
      id: string;
      storage_path: string;
      thumb_storage_path: string | null;
    }>(
      Prisma.sql`select id, storage_path, thumb_storage_path from app_core.character_cover_assets where id = any(${misses}::uuid[])`,
      AbortSignal.timeout(5000)
    );
    if (!assets.length) return urls;

    const byPath = new Map<string, string[]>();
    for (const asset of assets) {
      const targetPath = asset.thumb_storage_path?.trim() || asset.storage_path;
      const list = byPath.get(targetPath);
      if (list) list.push(asset.id);
      else byPath.set(targetPath, [asset.id]);
    }

    const uniquePaths = [...byPath.keys()];
    const storage = getSupabaseClient().storage.from(BUCKET);
    let signedCount = 0;
    let firstError: unknown;

    for (let offset = 0; offset < uniquePaths.length; offset += PUBLIC_COVER_BATCH_CHUNK_SIZE) {
      const chunk = uniquePaths.slice(offset, offset + PUBLIC_COVER_BATCH_CHUNK_SIZE);
      try {
        const result = await bounded(
          storage.createSignedUrls(chunk, PUBLIC_COVER_TTL_SECONDS),
          10_000
        );
        if (result.error) {
          if (firstError === undefined) firstError = result.error;
          continue;
        }
        for (const item of result.data ?? []) {
          const ids = item.path ? byPath.get(item.path) : undefined;
          if (!ids || item.error || !item.signedUrl) {
            if (item.error && firstError === undefined) firstError = item.error;
            continue;
          }
          for (const id of ids) {
            writeCache(publicThumbSigned, id, item.signedUrl, PUBLIC_COVER_CACHE_MS);
            urls.set(id, item.signedUrl);
            signedCount += 1;
          }
        }
      } catch (err) {
        if (firstError === undefined) firstError = err;
      }
    }

    if (firstError !== undefined || signedCount < assets.length) {
      reqLog.warn(
        {
          err: firstError,
          event: 'creator_cover.public_sign_degraded',
          cover_count: assets.length,
          signed_count: signedCount,
          mode: 'batch_static_thumb',
        },
        'Public creator cover batch signing partially unavailable'
      );
    }
  } catch (err) {
    reqLog.warn(
      {
        err,
        event: 'creator_cover.public_sign_degraded',
        cover_count: misses.length,
        signed_count: 0,
        mode: 'batch_static_thumb',
      },
      'Public creator covers unavailable'
    );
  }
  return urls;
}

/** Call only after character access authorization. Storage is private even for draft covers. */
export async function resolveCreatorCoverUrl(assetId: string): Promise<string | null> {
  const cached = originalSigned.get(assetId);
  if (cached && cached.expires > Date.now()) return cached.url;
  const asset = await findAsset(assetId);
  if (!asset) return null;
  const { data, error } = await bounded(
    getSupabaseClient()
      .storage.from(BUCKET)
      .createSignedUrl(String(asset.storage_path), ORIGINAL_COVER_TTL_SECONDS),
    10_000
  );
  if (error || !data?.signedUrl) throw new Error('creator_cover_sign_failed', { cause: error });
  writeCache(originalSigned, assetId, data.signedUrl, ORIGINAL_COVER_CACHE_MS);
  return data.signedUrl;
}

/** Batch-sign owner original covers for creator lists; reuses the 30m originalSigned cache. */
export async function resolveCreatorCoverUrls(assetIds: string[]): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  const misses: string[] = [];
  const now = Date.now();
  for (const id of new Set(assetIds)) {
    const hit = originalSigned.get(id);
    if (hit && hit.expires > now) urls.set(id, hit.url);
    else if (/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)) misses.push(id);
  }
  if (!misses.length) return urls;

  const assets = await queryRestShapedRows<{ id: string; storage_path: string }>(
    Prisma.sql`select id, storage_path from app_core.character_cover_assets where id = any(${misses}::uuid[])`,
    AbortSignal.timeout(5_000)
  );
  if (!assets.length) return urls;

  const byPath = new Map<string, string[]>();
  for (const asset of assets) {
    const list = byPath.get(asset.storage_path);
    if (list) list.push(asset.id);
    else byPath.set(asset.storage_path, [asset.id]);
  }

  const uniquePaths = [...byPath.keys()];
  const storage = getSupabaseClient().storage.from(BUCKET);
  for (let offset = 0; offset < uniquePaths.length; offset += PUBLIC_COVER_BATCH_CHUNK_SIZE) {
    const chunk = uniquePaths.slice(offset, offset + PUBLIC_COVER_BATCH_CHUNK_SIZE);
    const result = await bounded(
      storage.createSignedUrls(chunk, ORIGINAL_COVER_TTL_SECONDS),
      10_000
    );
    if (result.error) throw new Error('creator_cover_sign_failed', { cause: result.error });
    for (const item of result.data ?? []) {
      const ids = item.path ? byPath.get(item.path) : undefined;
      if (!ids || item.error || !item.signedUrl) {
        throw new Error('creator_cover_sign_failed', { cause: item.error });
      }
      for (const id of ids) {
        writeCache(originalSigned, id, item.signedUrl, ORIGINAL_COVER_CACHE_MS);
        urls.set(id, item.signedUrl);
      }
    }
  }
  return urls;
}

export async function getCreatorCoverAsset(
  assetId: string,
  userId: string
): Promise<CreatorCoverAsset> {
  const asset = await findAsset(assetId);
  if (!asset || asset.owner_user_id !== userId) throw new Error('creator_cover_not_found');
  const url = await resolveCreatorCoverUrl(assetId);
  if (!url) throw new Error('creator_cover_not_found');
  return {
    id: String(asset.id),
    image_url: url,
    width: Number(asset.width),
    height: Number(asset.height),
  };
}

async function artifactBytes(artifactId: string, userId: string): Promise<Buffer> {
  const db = getDomainDb('media_plaza');
  const { data: artifact, error } = await db
    .from('image_plaza_artifacts')
    .select('attempt_id,storage_path')
    .eq('id', artifactId)
    .abortSignal(AbortSignal.timeout(5000))
    .maybeSingle();
  if (error) throw new Error('creator_cover_source_read_failed', { cause: error });
  if (!artifact) throw new Error('creator_cover_not_found');
  const { data: attempt, error: attemptError } = await db
    .from('image_plaza_attempts')
    .select('id')
    .eq('id', String(artifact.attempt_id))
    .eq('user_id', userId)
    .eq('status', 'ready')
    .abortSignal(AbortSignal.timeout(5000))
    .maybeSingle();
  if (attemptError) throw new Error('creator_cover_source_read_failed', { cause: attemptError });
  if (!attempt) throw new Error('creator_cover_not_found');
  // Read only an authenticated, owned artifact path; never a client-supplied URL.
  return downloadPlazaImage(String(artifact.storage_path));
}

export async function createCreatorCoverAsset(
  input: CreatorCoverRequest,
  userId: string
): Promise<CreatorCoverAsset> {
  const existing = await findAsset(input.id);
  if (existing) return getCreatorCoverAsset(input.id, userId);
  const bytes =
    input.source === 'artifact'
      ? await artifactBytes(input.artifact_id, userId)
      : Buffer.from(input.image_base64.replace(/^data:image\/[a-z+]+;base64,/, ''), 'base64');
  return storeCreatorCoverBytes(
    input.id,
    userId,
    bytes,
    input.source === 'upload' ? input.mime_type : undefined
  );
}

async function uploadOriginalAndThumb(
  id: string,
  storagePath: string,
  bytes: Buffer,
  mimeType: string
): Promise<string | null> {
  const storage = getSupabaseClient().storage.from(BUCKET);
  let thumb: { bytes: Buffer; mimeType: string } | null = null;
  try {
    thumb = await generateCoverThumbnail(bytes);
  } catch (err) {
    log.warn(
      { err, event: 'creator_cover.thumb_generate_degraded', asset_id: id },
      'Creator cover static thumbnail generation degraded to original'
    );
  }
  const candidateThumbPath = thumb ? toStaticThumbPath(storagePath) : null;
  const uploadOriginal = bounded(
    storage.upload(storagePath, bytes, {
      contentType: mimeType,
      upsert: false,
      cacheControl: '31536000',
    })
  );
  const uploadThumb =
    thumb && candidateThumbPath
      ? bounded(
          storage.upload(candidateThumbPath, thumb.bytes, {
            contentType: thumb.mimeType,
            upsert: false,
            cacheControl: '31536000',
          }),
          15_000
        )
          .then(({ error }) => {
            if (error) throw error;
            return candidateThumbPath;
          })
          .catch((err: unknown) => {
            log.warn(
              { err, event: 'creator_cover.thumb_generate_degraded', asset_id: id },
              'Creator cover static thumbnail generation degraded to original'
            );
            return null;
          })
      : Promise.resolve(null);

  const [originalResult, thumbStoragePath] = await Promise.all([uploadOriginal, uploadThumb]);
  if (originalResult.error) {
    if (thumbStoragePath) {
      await bounded(storage.remove([thumbStoragePath])).catch(() => undefined);
    }
    throw new Error('creator_cover_upload_failed', { cause: originalResult.error });
  }
  return thumbStoragePath;
}

/** 同一个编号只存一次；已存在时直接返回原来那张（别人的编号按不存在处理）。 */
export async function storeCreatorCoverBytes(
  id: string,
  userId: string,
  bytes: Buffer,
  declaredMimeType?: string
): Promise<CreatorCoverAsset> {
  const validated = validatePlazaImage(bytes, declaredMimeType);
  const ext = validated.mimeType === 'image/jpeg' ? 'jpg' : validated.mimeType.split('/')[1];
  // Independent immutable object for concurrent/retried uploads; cleanup never touches the winner.
  const storagePath = `${userId}/${id}/${randomUUID()}.${ext}`;
  const storage = getSupabaseClient().storage.from(BUCKET);
  const thumbStoragePath = await uploadOriginalAndThumb(id, storagePath, bytes, validated.mimeType);

  let insertError: unknown = null;
  try {
    await queryRestShapedRows<{ id: string }>(
      Prisma.sql`insert into app_core.character_cover_assets (
        id, owner_user_id, storage_path, thumb_storage_path, mime_type, byte_size, width, height
      ) values (
        ${id}::uuid, ${userId}::uuid, ${storagePath}, ${thumbStoragePath},
        ${validated.mimeType}, ${bytes.byteLength}, ${validated.width}, ${validated.height}
      ) returning id`,
      AbortSignal.timeout(10_000)
    );
  } catch (err) {
    insertError = err;
  }

  if (insertError) {
    // A timeout may have committed. Re-read before compensating, retaining the file if ambiguous.
    const committed = await findAsset(id);
    if (!committed || committed.storage_path !== storagePath) {
      const cleanupPaths = thumbStoragePath ? [storagePath, thumbStoragePath] : [storagePath];
      await bounded(storage.remove(cleanupPaths)).catch(() => undefined);
    }
    if (!committed) throw new Error('creator_cover_save_failed', { cause: insertError });
    return getCreatorCoverAsset(id, userId);
  }

  const { data: signed, error: signError } = await bounded(
    storage.createSignedUrl(storagePath, ORIGINAL_COVER_TTL_SECONDS),
    10_000
  );
  if (signError || !signed?.signedUrl) {
    throw new Error('creator_cover_sign_failed', { cause: signError });
  }
  writeCache(originalSigned, id, signed.signedUrl, ORIGINAL_COVER_CACHE_MS);
  return {
    id,
    image_url: signed.signedUrl,
    width: validated.width,
    height: validated.height,
  };
}
