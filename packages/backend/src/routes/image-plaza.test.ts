import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import imagePlazaRoutes from './image-plaza.js';
import { ANONYMOUS_VIEWER_ID } from '../lib/viewer.js';

const mocks = vi.hoisted(() => ({
  runtime: vi.fn(),
  classify: vi.fn(),
  moderate: vi.fn(),
  model: vi.fn(),
  prompt: vi.fn(),
  share: vi.fn(),
  work: vi.fn(),
  update: vi.fn(),
  user: vi.fn(),
  list: vi.fn(),
  videoReference: vi.fn(),
}));
vi.mock('../features/image-plaza/config.js', () => ({
  getImagePlazaFeedRuntimeConfig: mocks.runtime,
  getImagePlazaRuntimeConfig: mocks.runtime,
  publicImagePlazaFeedTags: () => [{ id: 'all', label: '全部' }],
}));
vi.mock('../features/image-plaza/moderation.js', async (original) => ({
  ...(await original<typeof import('../features/image-plaza/moderation.js')>()),
  moderateImagePlazaShare: mocks.moderate,
}));
vi.mock('../features/image-plaza/tagging.js', async (original) => ({
  ...(await original<typeof import('../features/image-plaza/tagging.js')>()),
  classifyImagePlazaTags: mocks.classify,
}));
vi.mock('../features/image-plaza/repository.js', () => ({
  ImagePlazaRepository: class {
    getArtifactModelId = mocks.model;
    loadSharePrompt = mocks.prompt;
    shareArtifact = mocks.share;
    getWork = mocks.work;
    updateWorkTagsIfEmpty = mocks.update;
    listWorks = mocks.list;
    createVideoReferenceFromImageArtifact = mocks.videoReference;
  },
}));
vi.mock('../middleware/auth.js', () => ({
  requireTelegramAuth: vi.fn(async () => {}),
  optionalTelegramAuth: vi.fn(async () => {}),
}));
vi.mock('../lib/user.js', () => ({
  getOrCreateDbUser: mocks.user,
}));
vi.mock('../platform/config.js', () => ({
  config: { imagePlaza: { workerEnabled: true, apiKey: '' } },
}));

const artifactId = '11111111-1111-4111-8111-111111111111';
let app: FastifyInstance;
let storedTags: string[];
beforeEach(async () => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: 'owner' });
  mocks.list.mockResolvedValue({ works: [], nextCursor: null });
  mocks.videoReference.mockResolvedValue({
    id: '22222222-2222-4222-8222-222222222222',
    image_url: 'https://example.com/reference.webp',
    width: 1024,
    height: 1536,
  });
  storedTags = [];
  mocks.runtime.mockResolvedValue({
    enabled: true,
    tags: [
      { id: 'portrait', label: '肖像', enabled: true, sort_order: 0 },
      { id: 'disabled', label: '禁用', enabled: false, sort_order: 1 },
    ],
    catalog: { models: [{ id: 'model', name: 'Model' }] },
    rebateRate: 0.1,
  });
  mocks.model.mockResolvedValue('model');
  mocks.prompt.mockResolvedValue('portrait description');
  mocks.moderate.mockResolvedValue({
    approved: true,
    reasonCode: 'ok',
    model: 'deepseek-v4.1-flash-1017',
  });
  mocks.classify.mockResolvedValue(['portrait']);
  mocks.share.mockImplementation(async (input: { tags: string[] }) => {
    storedTags = input.tags;
    return { workId: 'work', alreadyShared: false, rewardCredits: 10 };
  });
  mocks.work.mockImplementation(async () => ({
    id: 'work',
    media_type: 'image',
    tags: [...storedTags],
  }));
  mocks.update.mockResolvedValue(true);
  app = Fastify();
  // x-anonymous 模拟 Web 游客（没有登录凭据）。
  app.addHook('preHandler', async (request) => {
    if (!request.headers['x-anonymous']) Object.assign(request, { user: { id: 1 } });
  });
  await app.register(imagePlazaRoutes);
  await app.ready();
});
afterEach(async () => {
  await app.close();
});

function share(tags?: string[]) {
  return app.inject({
    method: 'POST',
    url: '/api/image-plaza/share',
    payload: { artifact_id: artifactId, title: 'Test artwork', ...(tags ? { tags } : {}) },
  });
}

it('rejects video prompts over 5000 before runtime/provider/repository work', async () => {
  const response = await app.inject({
    method: 'POST',
    url: `/api/image-plaza/conversations/${artifactId}/video-attempts`,
    payload: {
      prompt: '长'.repeat(5001),
      quote_id: artifactId,
      idempotency_key: '22222222-2222-4222-8222-222222222222',
    },
  });
  expect(response.statusCode).toBe(400);
  expect(response.json().error.code).toBe('BAD_REQUEST');
  expect(mocks.runtime).not.toHaveBeenCalled();
});
function deferClassification() {
  let resolve!: (value: string[]) => void;
  mocks.classify.mockReturnValue(
    new Promise<string[]>((done) => {
      resolve = done;
    })
  );
  return (tags: string[]) => resolve(tags);
}

describe('image plaza feed contract', () => {
  it('passes explicit sort and normalized filters and preserves legacy omission', async () => {
    expect(
      (await app.inject('/api/image-plaza/feed?sort=recommended&tag=portrait&search=cat'))
        .statusCode
    ).toBe(200);
    expect(mocks.list).toHaveBeenLastCalledWith({
      userId: 'owner',
      sort: 'recommended',
      search: 'cat',
      tagLabels: ['肖像'],
      limit: 20,
    });
    expect((await app.inject('/api/image-plaza/feed')).statusCode).toBe(200);
    expect(mocks.list).toHaveBeenLastCalledWith({ userId: 'owner', limit: 20 });
  });
  it('serves guests the public feed and config as the anonymous viewer', async () => {
    const headers = { 'x-anonymous': '1' };
    expect((await app.inject({ url: '/api/image-plaza/feed', headers })).statusCode).toBe(200);
    expect(mocks.list).toHaveBeenLastCalledWith({ userId: ANONYMOUS_VIEWER_ID, limit: 20 });
    expect(mocks.user).not.toHaveBeenCalled();
  });
  it('rejects invalid sort and translates rejected cursor into a refreshable 400', async () => {
    expect((await app.inject('/api/image-plaza/feed?sort=heat')).statusCode).toBe(400);
    expect(mocks.list).not.toHaveBeenCalled();
    mocks.list.mockRejectedValueOnce(new Error('IMAGE_PLAZA_INVALID_CURSOR'));
    const result = await app.inject('/api/image-plaza/feed?sort=latest&cursor=old');
    expect(result.statusCode).toBe(400);
    expect(result.json().error.code).toBe('IMAGE_PLAZA_INVALID_CURSOR');
  });
});

describe('image artifact video reference', () => {
  it('maps a ready image artifact through the authenticated repository boundary', async () => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/image-plaza/image-artifacts/${artifactId}/video-reference`,
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.videoReference).toHaveBeenCalledWith(artifactId, 'owner');
    expect(response.json().data.artifact).toMatchObject({
      id: '22222222-2222-4222-8222-222222222222',
      width: 1024,
      height: 1536,
    });
  });

  it('rejects malformed and inaccessible artifact ids without exposing details', async () => {
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/image-plaza/image-artifacts/not-a-uuid/video-reference',
        })
      ).statusCode
    ).toBe(400);
    expect(mocks.videoReference).not.toHaveBeenCalled();

    mocks.videoReference.mockRejectedValueOnce(new Error('image_plaza_artifact_not_found'));
    const missing = await app.inject({
      method: 'POST',
      url: `/api/image-plaza/image-artifacts/${artifactId}/video-reference`,
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('NOT_FOUND');
  });
});

describe('image plaza share auto tags', () => {
  it('preserves explicit client tags after moderation without calling tagging LLM', async () => {
    const response = await share(['portrait']);
    expect(response.statusCode).toBe(200);
    expect(response.json().data.work.tags).toEqual(['portrait']);
    expect(mocks.prompt).toHaveBeenCalledWith(artifactId, 'owner');
    expect(mocks.moderate).toHaveBeenCalledOnce();
    expect(mocks.classify).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('blocks sharing and rebate with 422 when prompt moderation rejects the content', async () => {
    const { ImagePlazaShareModerationError } =
      await import('../features/image-plaza/moderation.js');
    mocks.moderate.mockRejectedValueOnce(
      new ImagePlazaShareModerationError('image_plaza_share_rejected', 'unappealing_aesthetic')
    );
    const response = await share([]);
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('SHARE_CONTENT_REJECTED');
    expect(mocks.classify).not.toHaveBeenCalled();
    expect(mocks.share).not.toHaveBeenCalled();
  });

  it('fails closed with 503 when prompt moderation upstream is unavailable', async () => {
    const { ImagePlazaShareModerationError } =
      await import('../features/image-plaza/moderation.js');
    mocks.moderate.mockRejectedValueOnce(
      new ImagePlazaShareModerationError(
        'image_plaza_share_moderation_unavailable',
        'upstream_error'
      )
    );
    const response = await share([]);
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('SHARE_MODERATION_UNAVAILABLE');
    expect(mocks.share).not.toHaveBeenCalled();
  });

  it.each(['unknown', 'disabled'])('rejects invalid client tag %s before sharing', async (tag) => {
    expect((await share([tag])).statusCode).toBe(400);
    expect(mocks.share).not.toHaveBeenCalled();
    expect(mocks.classify).not.toHaveBeenCalled();
  });

  it('classifies omitted tags synchronously and retains reward semantics', async () => {
    const response = await share();
    expect(response.statusCode).toBe(200);
    expect(response.json().data).toMatchObject({
      work: { tags: ['portrait'] },
      reward_credits: 10,
      already_shared: false,
      has_completed_first_share: true,
    });
    expect(mocks.prompt).toHaveBeenCalledWith(artifactId, 'owner');
    expect(mocks.classify).toHaveBeenCalledOnce();
    expect(mocks.share).toHaveBeenCalledOnce();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('shares empty tags after 2 seconds then backfills without repeating the share RPC', async () => {
    const resolve = deferClassification();
    const response = await share([]);
    expect(response.statusCode).toBe(200);
    expect(response.json().data.work.tags).toEqual([]);
    expect(mocks.update).not.toHaveBeenCalled();
    resolve(['portrait']);
    await vi.waitFor(() =>
      expect(mocks.update).toHaveBeenCalledWith('work', 'owner', ['portrait'])
    );
    expect(mocks.classify).toHaveBeenCalledOnce();
    expect(mocks.share).toHaveBeenCalledOnce();
  });

  it('preserves the first snapshot on an already shared artifact', async () => {
    const resolve = deferClassification();
    mocks.share.mockResolvedValue({ workId: 'work', alreadyShared: true, rewardCredits: 0 });
    storedTags = ['portrait'];
    const response = await share([]);
    expect(response.json().data).toMatchObject({
      already_shared: true,
      reward_credits: 0,
      work: { tags: ['portrait'] },
    });
    resolve(['portrait']);
    await new Promise<void>((done) => setImmediate(done));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.share).toHaveBeenCalledOnce();
  });

  it('keeps sharing successful on synchronous classification failure', async () => {
    mocks.classify.mockResolvedValueOnce([]);
    const response = await share([]);
    expect(response.statusCode).toBe(200);
    expect(response.json().data.work.tags).toEqual([]);
  });

  it('handles empty late results and conditional update failure without affecting the response', async () => {
    const resolve = deferClassification();
    const response = await share([]);
    resolve([]);
    await new Promise<void>((done) => setImmediate(done));
    expect(response.statusCode).toBe(200);
    expect(mocks.update).not.toHaveBeenCalled();
    const next = deferClassification();
    mocks.update.mockRejectedValueOnce(new Error('image_plaza_tagging_update_failed'));
    const nextResponse = await share([]);
    next(['portrait']);
    await vi.waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(nextResponse.statusCode).toBe(200);
    expect(mocks.share).toHaveBeenCalledTimes(2);
  });
});
