import type { FastifyBaseLogger } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    in: vi.fn(),
    abortSignal: vi.fn(),
    maybeSingle: vi.fn(),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.in.mockReturnValue(query);
  query.abortSignal.mockReturnValue(query);
  return {
    query,
    from: vi.fn().mockReturnValue(query),
    queryRestShapedRows: vi.fn(),
    storage: vi.fn(),
    download: vi.fn(),
  };
});
vi.mock('../../lib/db.js', () => ({
  queryRestShapedRows: mocks.queryRestShapedRows,
}));
vi.mock('../../lib/supabase.js', () => ({
  getDomainDb: () => ({ from: mocks.from }),
  getSupabaseClient: () => ({ storage: { from: mocks.storage } }),
}));
vi.mock('../image-plaza/storage.js', () => ({
  downloadPlazaImage: mocks.download,
  validatePlazaImage: vi.fn(),
}));
vi.mock('../../lib/image-thumbnail.js', () => ({
  generateCoverThumbnail: vi.fn(async () => ({
    bytes: Buffer.from('thumb-webp'),
    mimeType: 'image/webp',
  })),
  toStaticThumbPath: (path: string) => `thumbs/${path}.webp`,
}));
import {
  assertCreatorCoverAssetOwned,
  clearCreatorCoverCache,
  createCreatorCoverAsset,
  getCreatorCoverAsset,
  resolveCreatorCoverUrl,
  resolveCreatorCoverUrls,
  resolvePublicCreatorCoverUrls,
  storeCreatorCoverBytes,
} from './covers.js';
import { validatePlazaImage } from '../image-plaza/storage.js';

beforeEach(() => {
  clearCreatorCoverCache();
  mocks.from.mockClear();
  mocks.query.maybeSingle.mockReset();
  mocks.query.eq.mockClear();
  mocks.queryRestShapedRows.mockReset();
  mocks.storage.mockClear();
  mocks.download.mockClear();
});
describe('private creator cover authorization', () => {
  it('never signs an asset belonging to another user', async () => {
    mocks.queryRestShapedRows.mockResolvedValue([
      { id: 'cover', owner_user_id: 'someone-else', storage_path: 'p/1', width: 100, height: 100 },
    ]);
    await expect(getCreatorCoverAsset('cover', 'viewer')).rejects.toThrow('not_found');
    await expect(assertCreatorCoverAssetOwned('cover', 'viewer')).rejects.toThrow('not_found');
    expect(mocks.storage).not.toHaveBeenCalled();
  });
  it('checks the owning generation before reading the generated image', async () => {
    mocks.queryRestShapedRows.mockResolvedValueOnce([]);
    mocks.query.maybeSingle
      .mockResolvedValueOnce({
        data: { attempt_id: 'attempt', storage_path: 'owned-image' },
        error: null,
      })
      .mockResolvedValueOnce({ data: null, error: null });
    await expect(
      createCreatorCoverAsset(
        { id: 'cover', source: 'artifact', artifact_id: 'artifact' },
        'viewer'
      )
    ).rejects.toThrow('not_found');
    expect(mocks.query.eq).toHaveBeenCalledWith('user_id', 'viewer');
    expect(mocks.query.eq).toHaveBeenCalledWith('status', 'ready');
    expect(mocks.download).not.toHaveBeenCalled();
  });
  it('does not overwrite another author asset through an idempotency collision', async () => {
    mocks.queryRestShapedRows.mockResolvedValue([
      { id: 'cover', owner_user_id: 'someone-else', storage_path: 'p/1', width: 100, height: 100 },
    ]);
    await expect(
      createCreatorCoverAsset(
        { id: 'cover', source: 'artifact', artifact_id: 'artifact' },
        'viewer'
      )
    ).rejects.toThrow('not_found');
    expect(mocks.storage).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
  });
});

it('batch-signs uncached public covers using static thumb_storage_path (or original fallback) without transform, reuses 12h cache, and isolates detail original cache', async () => {
  const ids = Array.from(
    { length: 12 },
    (_, i) => '70000000-0000-4000-8000-' + String(i + 1).padStart(12, '0')
  );
  const assets = ids.map((id, i) => ({
    id,
    storage_path: 'p/' + i + '.png',
    thumb_storage_path: i === 0 ? 'thumbs/p/0.webp' : null,
  }));
  mocks.queryRestShapedRows.mockResolvedValueOnce(assets);
  const createSignedUrls = vi.fn(async (paths: string[]) => ({
    error: null,
    data: paths.map((path) => ({ path, signedUrl: 'signed/' + path, error: null })),
  }));
  const createSignedUrl = vi.fn(async (path: string) => ({
    error: null,
    data: { signedUrl: 'orig/' + path },
  }));
  mocks.storage.mockReturnValue({ createSignedUrls, createSignedUrl });
  const log = { warn: vi.fn() } as unknown as FastifyBaseLogger;

  const cold = await resolvePublicCreatorCoverUrls([...ids, ids[0]!], log);
  const hot = await resolvePublicCreatorCoverUrls(ids, log);

  expect(cold.get(ids[0]!)).toBe('signed/thumbs/p/0.webp');
  expect(cold.get(ids[1]!)).toBe('signed/p/1.png');
  expect([...hot].sort()).toEqual([...cold].sort());
  expect(mocks.queryRestShapedRows).toHaveBeenCalledTimes(1);
  expect(createSignedUrls).toHaveBeenCalledTimes(1);
  expect(createSignedUrls).toHaveBeenCalledWith(
    ['thumbs/p/0.webp', ...ids.slice(1).map((_, idx) => 'p/' + (idx + 1) + '.png')],
    86_400
  );
  expect(createSignedUrl).not.toHaveBeenCalled();

  // Detail cover stays original (60m TTL) and does not collide with lobby thumbnail cache.
  mocks.queryRestShapedRows.mockResolvedValueOnce([
    { id: ids[0], owner_user_id: 'author', storage_path: 'p/0.png', width: 1024, height: 1024 },
  ]);
  const detailUrl = await resolveCreatorCoverUrl(ids[0]!);
  expect(detailUrl).toBe('orig/p/0.png');
  expect(createSignedUrl).toHaveBeenLastCalledWith('p/0.png', 3600);

  // DB failure on an uncached asset keeps already cached thumbnails intact.
  mocks.queryRestShapedRows.mockRejectedValueOnce(new Error('unavailable'));
  const mixed = await resolvePublicCreatorCoverUrls(
    [ids[0]!, '70000000-0000-4000-8000-000000000099'],
    log
  );
  expect([...mixed]).toEqual([[ids[0], 'signed/thumbs/p/0.webp']]);
  expect(log.warn).toHaveBeenCalledWith(
    expect.objectContaining({
      event: 'creator_cover.public_sign_degraded',
      mode: 'batch_static_thumb',
    }),
    expect.any(String)
  );
});

it('degrades partial batch signing failures without failing the whole response', async () => {
  const idA = '70000000-0000-4000-8000-0000000000a1';
  const idB = '70000000-0000-4000-8000-0000000000b2';
  mocks.queryRestShapedRows.mockResolvedValueOnce([
    { id: idA, storage_path: 'p/a.png', thumb_storage_path: 'thumbs/p/a.webp' },
    { id: idB, storage_path: 'p/b.png', thumb_storage_path: 'thumbs/p/b.webp' },
  ]);
  const createSignedUrls = vi.fn(async () => ({
    error: null,
    data: [
      { path: 'thumbs/p/a.webp', signedUrl: 'signed/thumbs/p/a.webp', error: null },
      { path: 'thumbs/p/b.webp', signedUrl: null, error: 'Object not found' },
    ],
  }));
  mocks.storage.mockReturnValue({ createSignedUrls });
  const log = { warn: vi.fn() } as unknown as FastifyBaseLogger;

  const result = await resolvePublicCreatorCoverUrls([idA, idB], log);
  expect(result.get(idA)).toBe('signed/thumbs/p/a.webp');
  expect(result.has(idB)).toBe(false);
  expect(log.warn).toHaveBeenCalledWith(
    expect.objectContaining({
      event: 'creator_cover.public_sign_degraded',
      cover_count: 2,
      signed_count: 1,
      mode: 'batch_static_thumb',
    }),
    expect.any(String)
  );
});

it('batch-signs large cold misses in a single chunk without degrading to warning logs', async () => {
  const ids = Array.from(
    { length: 26 },
    (_, i) => '70000000-0000-4000-8000-' + String(i + 101).padStart(12, '0')
  );
  const assets = ids.map((id, i) => ({
    id,
    storage_path: 'bulk/' + i + '.png',
    thumb_storage_path: 'thumbs/bulk/' + i + '.webp',
  }));
  mocks.queryRestShapedRows.mockResolvedValueOnce(assets);
  const createSignedUrls = vi.fn().mockResolvedValue({
    error: null,
    data: assets.map((a) => ({
      path: a.thumb_storage_path,
      signedUrl: 'batch/' + a.id,
      error: null,
    })),
  });
  const createSignedUrl = vi.fn();
  mocks.storage.mockReturnValue({ createSignedUrls, createSignedUrl });
  const log = { warn: vi.fn() } as unknown as FastifyBaseLogger;

  const result = await resolvePublicCreatorCoverUrls(ids, log);
  expect(result.size).toBe(26);
  expect(result.get(ids[0]!)).toBe('batch/' + ids[0]);
  expect(createSignedUrls).toHaveBeenCalledWith(
    assets.map((a) => a.thumb_storage_path),
    86_400
  );
  expect(createSignedUrl).not.toHaveBeenCalled();
  expect(log.warn).not.toHaveBeenCalled();
});

it('batch-signs owner original covers and reuses the 30m cache', async () => {
  const idA = '70000000-0000-4000-8000-000000000201';
  const idB = '70000000-0000-4000-8000-000000000202';
  mocks.queryRestShapedRows.mockResolvedValueOnce([
    { id: idA, storage_path: 'owner/a.jpg' },
    { id: idB, storage_path: 'owner/b.jpg' },
  ]);
  const createSignedUrls = vi.fn(async (paths: string[]) => ({
    error: null,
    data: paths.map((path) => ({ path, signedUrl: 'orig-batch/' + path, error: null })),
  }));
  mocks.storage.mockReturnValue({ createSignedUrls });

  const cold = await resolveCreatorCoverUrls([idA, idB, idA]);
  const hot = await resolveCreatorCoverUrls([idA, idB]);

  expect(cold.get(idA)).toBe('orig-batch/owner/a.jpg');
  expect(cold.get(idB)).toBe('orig-batch/owner/b.jpg');
  expect([...hot].sort()).toEqual([...cold].sort());
  expect(mocks.queryRestShapedRows).toHaveBeenCalledTimes(1);
  expect(createSignedUrls).toHaveBeenCalledTimes(1);
  expect(createSignedUrls).toHaveBeenCalledWith(['owner/a.jpg', 'owner/b.jpg'], 3600);
});

it('uploads original and thumbnail in parallel, inserts via direct DB, and signs without re-querying DB', async () => {
  const id = '70000000-0000-4000-8000-000000000301';
  const userId = '70000000-0000-4000-8000-000000000302';
  vi.mocked(validatePlazaImage).mockReturnValueOnce({
    mimeType: 'image/jpeg',
    width: 800,
    height: 1024,
  });
  const uploadOrder: string[] = [];
  const upload = vi.fn(async (path: string) => {
    uploadOrder.push(path);
    return { error: null };
  });
  const createSignedUrl = vi.fn(async (path: string) => ({
    error: null,
    data: { signedUrl: 'signed-direct/' + path },
  }));
  mocks.storage.mockReturnValue({ upload, createSignedUrl });
  mocks.queryRestShapedRows.mockResolvedValueOnce([{ id }]);

  const asset = await storeCreatorCoverBytes(id, userId, Buffer.from('jpeg-bytes'), 'image/jpeg');

  expect(upload).toHaveBeenCalledTimes(2);
  expect(uploadOrder[0]).toMatch(new RegExp(`^${userId}/${id}/.+\\.jpg$`));
  expect(uploadOrder[1]).toBe(`thumbs/${uploadOrder[0]}.webp`);
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.queryRestShapedRows).toHaveBeenCalledTimes(1);
  expect(createSignedUrl).toHaveBeenCalledTimes(1);
  expect(asset).toEqual({
    id,
    image_url: `signed-direct/${uploadOrder[0]}`,
    width: 800,
    height: 1024,
  });
});
