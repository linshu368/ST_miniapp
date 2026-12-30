import { emptyAdvancedCardContent, type AdvancedCard } from '@miniapp/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  create: vi.fn(),
  publish: vi.fn(),
  query: vi.fn(),
  hasCover: vi.fn(),
  storeCover: vi.fn(),
  transfer: vi.fn(),
}));
vi.mock('./repository.js', () => ({
  AdvancedCardRepository: class {
    get = mocks.get;
    create = mocks.create;
    publish = mocks.publish;
  },
}));
vi.mock('../../lib/db.js', () => ({ queryRestShapedRows: mocks.query }));
vi.mock('../../lib/image-thumbnail.js', () => ({ compressCover: async (bytes: Buffer) => bytes }));
vi.mock('../creator/covers.js', () => ({
  hasCreatorCoverAsset: mocks.hasCover,
  storeCreatorCoverBytes: mocks.storeCover,
}));
vi.mock('./images.js', async (original) => ({
  ...(await original<typeof import('./images.js')>()),
  transferCardImage: mocks.transfer,
}));

import { importPurchasedCard } from './batch-import.js';

const owner = '00000000-0000-4000-8000-000000000001';
const raw = (extra: Record<string, unknown> = {}) => ({
  title: '灯塔',
  description: '一座没有船来的灯塔',
  introPage: '<p>欢迎</p>',
  prompt: { systemPrompt: '你是守塔人' },
  ...extra,
});
const input = (extra: Record<string, unknown> = {}) => ({
  owner_user_id: owner,
  batch: '2026-12-30',
  raw: raw(extra),
  cover_base64: Buffer.from('图').toString('base64'),
  publish: true,
});
const stored = (card: Partial<AdvancedCard>) => ({
  revision: 1,
  state: 'draft',
  visibility: 'private',
  import_source: 'other',
  content: emptyAdvancedCardContent(),
  ...card,
});

describe('导入买来的卡', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.get.mockRejectedValue(Object.assign(new Error(), { code: 'P0404' }));
    mocks.create.mockImplementation(async (card) => stored(card));
    mocks.publish.mockImplementation(async () => stored({ state: 'ready', visibility: 'public' }));
    // 第一次查用户在不在，第二次查图有没有用过
    mocks.query.mockResolvedValueOnce([{ id: owner }]).mockResolvedValue([]);
  });

  it('记下批次、补上封面；没写标签也直接公开', async () => {
    const result = await importPurchasedCard(input());
    const card = mocks.create.mock.calls[0]![0];
    expect(card).toMatchObject({ ownerId: owner, batch: '2026-12-30', source: 'other' });
    expect(card.content.info.tags).toEqual([]);
    expect(card.content.display.cover).toBe(`asset:${mocks.storeCover.mock.calls[0]![0]}`);
    expect(result).toMatchObject({ created: true, public: true, cover_used: true, missing: [] });
  });

  it('别的卡用过的图不收，也不建卡', async () => {
    mocks.query
      .mockReset()
      .mockResolvedValueOnce([{ id: owner }])
      .mockResolvedValue([{ id: 'x' }]);
    await expect(importPurchasedCard(input())).rejects.toMatchObject({
      code: 'ADVANCED_COVER_USED',
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('同一份文件再导一次，沿用原来那张，不动图也不重复公开', async () => {
    mocks.get.mockResolvedValue(stored({ state: 'ready', visibility: 'public' }));
    const result = await importPurchasedCard(input());
    expect(result).toMatchObject({ created: false, public: true, cover_used: false });
    for (const spy of [mocks.create, mocks.publish, mocks.storeCover])
      expect(spy).not.toHaveBeenCalled();
  });
});
