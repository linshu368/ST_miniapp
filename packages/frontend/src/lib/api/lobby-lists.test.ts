import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { LOBBY_CARDS_PAGE_SIZE, type CharacterSummary } from '@miniapp/shared';

vi.mock('./lobby-fetch', () => ({ fetchLobby: vi.fn() }));
import { fetchLobby } from './lobby-fetch';
import { readLobbyCardPool, readLobbyOrder, rememberLobbyCards } from './lobby-cards';
import { lobbyDirectoryKey, prefetchLobbyDirectory, type LobbyView } from './lobby-directory';
import { readStoredLobbyList } from './lobby-storage';

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => id(from + i));
const card = (cardId: string): CharacterSummary => ({
  id: cardId,
  name: 'Fixture',
  description: '',
  avatar_url: 'https://example.invalid/a.png',
  personality_tags: [],
  author_name: 'Fixture',
  is_featured: false,
});
const NONE = new Map<string, CharacterSummary>();
const ids = (cards: { id: string }[]) => cards.map((item) => item.id);

let client: QueryClient;
let storage: Map<string, string>;
beforeEach(() => {
  vi.useFakeTimers();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  storage = new Map();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    setTimeout,
  });
  vi.mocked(fetchLobby).mockReset();
});
afterEach(() => {
  vi.runAllTimers();
  client.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('按顺序显示已经取到的卡', () => {
  it('只显示到第一张没取到的为止，别的榜里见过的也不跳着显示', () => {
    rememberLobbyCards(client, [card(id(0)), card(id(1)), card(id(3))]);
    const read = (need: number) =>
      readLobbyOrder(range(0, 40), readLobbyCardPool(client), NONE, need);
    expect(ids(read(0).characters)).toEqual([id(0), id(1)]);
    expect(read(0)).toMatchObject({ hasTail: true, nextIds: [] });
    // 手里够用就不取；不够就一次取满一页，已经有的不重复取
    expect(read(2).nextIds).toEqual([]);
    expect(read(3).nextIds).toEqual([id(2), ...range(4, 4 + LOBBY_CARDS_PAGE_SIZE - 1)]);
    // 翻得更深时还是同一页，不会打断正在取的请求
    expect(read(30).nextIds).toEqual(read(3).nextIds);
  });

  it('下架的卡直接跳过，不再反复去取', () => {
    rememberLobbyCards(client, [card(id(0)), card(id(2))], range(0, 3));
    const view = readLobbyOrder(range(0, 3), readLobbyCardPool(client), NONE, 10);
    expect(ids(view.characters)).toEqual([id(0), id(2)]);
    expect(view).toMatchObject({ hasTail: false, nextIds: [] });
  });

  it('放久了的卡照常显示，同时去取新的', () => {
    rememberLobbyCards(client, range(0, 40).map(card));
    const view = readLobbyOrder(
      range(0, 40),
      readLobbyCardPool(client),
      NONE,
      40,
      Date.now() + 31 * 60_000
    );
    expect(view.characters).toHaveLength(40);
    expect(view.nextIds).toEqual(range(0, LOBBY_CARDS_PAGE_SIZE));
  });

  it('本地存的首屏先顶上；封面签名过期的要重新取', () => {
    const heads = new Map([
      [id(0), card(id(0))],
      [id(1), { ...card(id(1)), avatar_url: '' }],
    ]);
    const view = readLobbyOrder([id(0), id(1)], {}, heads, 12);
    expect(view.characters).toHaveLength(2);
    expect(view.nextIds).toEqual([id(1)]);
  });
});

describe('大厅目录', () => {
  const view: LobbyView = { sort: 'daily', zone: 'character' };
  const load = async (order: string[]) => {
    vi.mocked(fetchLobby).mockImplementation(async (path) =>
      path.startsWith('/directory')
        ? { order, characters: order.slice(0, 2).map(card) }
        : { characters: path.split('ids=')[1]!.split(',').map(card) }
    );
    vi.advanceTimersByTime(60_000);
    await prefetchLobbyDirectory(client, view);
  };

  it('顺序变了也不缩短已经翻到的部分：先补齐再换', async () => {
    await load(range(0, 30));
    rememberLobbyCards(client, range(2, 10).map(card));
    vi.mocked(fetchLobby).mockClear();
    const next = [...range(20, 25), ...range(0, 20)];
    await load(next);
    const { order } = client.getQueryData<{ order: string[] }>(lobbyDirectoryKey(view))!;
    expect(order).toEqual(next);
    expect(
      readLobbyOrder(order, readLobbyCardPool(client), NONE, 0).characters.length
    ).toBeGreaterThanOrEqual(10);
    expect(vi.mocked(fetchLobby).mock.calls.map(([path]) => path)).toEqual([
      expect.stringContaining('/directory?sort=daily&zone=character'),
      `/cards?ids=${range(22, 25).join(',')}`,
    ]);
  });

  it('补不齐时保留原来的列表', async () => {
    await load(range(0, 30));
    rememberLobbyCards(client, range(2, 10).map(card));
    vi.mocked(fetchLobby).mockImplementation(async (path) => {
      if (path.startsWith('/directory'))
        return { order: range(20, 30), characters: range(20, 22).map(card) };
      throw new Error('fixture offline');
    });
    vi.advanceTimersByTime(60_000);
    await prefetchLobbyDirectory(client, view);
    expect(client.getQueryData<{ order: string[] }>(lobbyDirectoryKey(view))!.order).toEqual(
      range(0, 30)
    );
  });

  it('只存首屏和顺序，下次打开直接用；同时清掉早先存的整份目录', async () => {
    storage.set('miniapp:lobby-characters:v4:latest', 'x'.repeat(100));
    await load(range(0, 30));
    vi.advanceTimersByTime(3000);
    expect([...storage.keys()]).toEqual(['miniapp:lobby-directory:v1:character:daily']);
    const stored = readStoredLobbyList('miniapp:lobby-directory:v1:character:daily')!;
    expect(stored.order).toHaveLength(30);
    expect(stored.characters).toHaveLength(2);
  });

  it.each(['broken', 'expired', 'future', 'shape'])('本地存的是 %s 时丢掉', (kind) => {
    const key = 'miniapp:lobby-directory:v1:character:daily';
    const savedAt =
      Date.now() + (kind === 'future' ? 60_000 : kind === 'expired' ? -86_400_001 : -1);
    const characters = kind === 'shape' ? [{ id: 'invalid' }] : [card(id(0))];
    storage.set(
      key,
      kind === 'broken' ? '{bad' : JSON.stringify({ savedAt, data: { characters } })
    );
    expect(readStoredLobbyList(key)).toBeUndefined();
    expect(storage.has(key)).toBe(false);
  });

  it('个人推荐不走公共目录；「推荐」下的分类带同一个种子，重新读取顺序不变', async () => {
    vi.mocked(fetchLobby).mockResolvedValue({ order: [], characters: [] });
    await prefetchLobbyDirectory(client, { sort: 'recommended', zone: 'character' });
    expect(fetchLobby).not.toHaveBeenCalled();
    const category: LobbyView = { sort: 'recommended', zone: 'character', category: 'chunai' };
    await prefetchLobbyDirectory(client, category);
    vi.advanceTimersByTime(60_000);
    await prefetchLobbyDirectory(client, category);
    const [first, second] = vi.mocked(fetchLobby).mock.calls.map(([path]) => path);
    expect(first).toMatch(/seed=\d+/);
    expect(second).toBe(first);
  });
});
