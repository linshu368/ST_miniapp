import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ characters: vi.fn(), scores: vi.fn(), covers: vi.fn() }));
vi.mock('../lib/db.js', () => ({
  prisma: { character: { findMany: mocks.characters }, $queryRaw: vi.fn(async () => []) },
  callDbFunction: vi.fn(),
}));
vi.mock('../features/creator/access.js', () => ({ discoverableCharacterWhere: { listed: true } }));
vi.mock('../features/creator/covers.js', () => ({ resolvePublicCreatorCoverUrls: mocks.covers }));
vi.mock('../features/lobby/recommendation.js', () => ({ getPublicLobbyHeadOrder: vi.fn() }));
vi.mock('../features/lobby/featured-snapshot.js', () => ({
  loadLobbyFeaturedIdSet: async () => new Set(),
}));
vi.mock('../features/lobby/board-stats.js', () => ({ loadLobbyBoardScores: mocks.scores }));
vi.mock('../features/lobby/ranking-stats.js', () => ({
  loadCharacterRankingScores: async () => ({ scores: new Map(), minSample: 1 }),
}));
vi.mock('../lib/supabase.js', () => ({ getDomainDb: vi.fn() }));
vi.mock('../lib/user.js', () => ({ getOrCreateDbUser: vi.fn() }));
vi.mock('../middleware/auth.js', () => ({
  optionalTelegramAuth: vi.fn(),
  requireTelegramAuth: vi.fn(),
}));
vi.mock('../platform/config.js', () => ({
  config: { supabase: { url: 'https://storage.example.invalid' } },
}));
import { clearDiscoverableCharactersCache } from './characters.js';
import lobbyDirectoryRoutes from './lobby-directory.js';

const id = (n: number) => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (n: number) => ({
  id: id(n),
  name: n === 25 ? '海岛' : `样例 ${n}`,
  description: '简介',
  avatar_url: '',
  tags: n % 2 ? ['纯爱'] : [],
  creator: '作者',
  created_at: new Date('2026-01-01T00:00:00Z'),
  listing: null,
  creation: n > 27 ? { card_format: 'advanced' } : null,
});
const rows = Array.from({ length: 30 }, (_, n) => row(n));

let app: FastifyInstance;
beforeEach(async () => {
  vi.clearAllMocks();
  clearDiscoverableCharactersCache();
  mocks.characters.mockResolvedValue(rows);
  mocks.covers.mockResolvedValue(new Map());
  mocks.scores.mockResolvedValue(new Map([[id(20), 2]]));
  app = Fastify();
  await app.register(lobbyDirectoryRoutes);
});
afterEach(() => app.close());

const directory = async (query: string) => {
  const response = await app.inject(`/api/characters/directory?${query}`);
  expect(response.statusCode).toBe(200);
  const data = response.json().data as { order: string[]; characters: { id: string }[] };
  // 首屏永远是顺序的开头
  expect(data.characters.map((card) => card.id)).toEqual(data.order.slice(0, 12));
  return { ...data, cache: String(response.headers['cache-control']) };
};

describe('大厅目录：完整顺序＋首屏', () => {
  it('榜单给出全部 id，只带前 12 张卡的内容，上榜的在最前', async () => {
    const { order, characters, cache } = await directory('sort=daily');
    expect(order).toHaveLength(30);
    expect(new Set(order).size).toBe(30);
    expect(order[0]).toBe(id(20));
    expect(characters).toHaveLength(12);
    expect(cache).toContain('max-age=60');
  });

  it('分区、分类、搜索都在服务端筛完再给首屏', async () => {
    expect((await directory('sort=latest&zone=world')).order).toEqual([id(28), id(29)]);
    const category = await directory('sort=latest&zone=character&category=chunai');
    expect(category.order).toHaveLength(14);
    const search = await directory(`sort=latest&q=${encodeURIComponent('海岛')}`);
    expect(search.order).toEqual([id(25)]);
    expect(search.cache).toBe('no-store');
  });

  it('「推荐」带同一个种子时两次顺序一样，换种子会变，且不缓存', async () => {
    const first = await directory('sort=recommended&seed=1');
    expect((await directory('sort=recommended&seed=1')).order).toEqual(first.order);
    expect((await directory('sort=recommended&seed=2')).order).not.toEqual(first.order);
    expect(first.cache).toBe('no-store');
  });

  it('底表过了 8 秒先给手里的、后台再取；超过一分钟才等新的', async () => {
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    const count = async () => (await directory('sort=latest')).order.length;
    expect(await count()).toBe(30);
    // 后台那次一直不回来，也不能拖住请求，更不会重复去取
    let finish!: (value: unknown) => void;
    mocks.characters.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    now.mockReturnValue(start + 20_000);
    expect(await count()).toBe(30);
    expect(await count()).toBe(30);
    expect(mocks.characters).toHaveBeenCalledTimes(2);
    finish(rows.slice(1));
    await vi.waitFor(async () => expect(await count()).toBe(29));

    // 后台取失败，照样用手里的
    mocks.characters.mockRejectedValueOnce(new Error('fixture offline'));
    now.mockReturnValue(start + 40_000);
    expect(await count()).toBe(29);

    mocks.characters.mockResolvedValue(rows.slice(2));
    now.mockReturnValue(start + 200_000);
    expect(await count()).toBe(28);
    now.mockRestore();
  });

  it.each([
    '',
    'sort=evil',
    'sort=daily&zone=all',
    'sort=daily&category=unknown',
    'sort=latest&q=',
  ])('参数不合法（%s）返回 400', async (query) => {
    expect((await app.inject(`/api/characters/directory?${query}`)).statusCode).toBe(400);
    expect(mocks.characters).not.toHaveBeenCalled();
  });
});

describe('按 id 取卡', () => {
  it('按请求的顺序返回，查询时带可见性条件，已下架的不返回', async () => {
    mocks.characters.mockResolvedValue([row(3), row(1)]);
    const response = await app.inject(`/api/characters/cards?ids=${[1, 2, 3].map(id).join(',')}`);
    expect(response.json().data.characters.map((card: { id: string }) => card.id)).toEqual([
      id(1),
      id(3),
    ]);
    expect(mocks.characters.mock.calls[0]?.[0].where).toEqual({
      AND: [{ listed: true }, { id: { in: [1, 2, 3].map(id) } }],
    });
  });

  it('id 不合法或超过一页就拒绝', async () => {
    for (const ids of ['', 'x', Array.from({ length: 25 }, (_, n) => id(n)).join(',')])
      expect((await app.inject(`/api/characters/cards?ids=${ids}`)).statusCode).toBe(400);
    expect(mocks.characters).not.toHaveBeenCalled();
  });
});
