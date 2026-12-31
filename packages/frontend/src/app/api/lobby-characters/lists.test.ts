import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getCards } from './cards/route';
import { GET as getDirectory } from './directory/route';

const id = '10000000-0000-4000-8000-000000000001';
const url = (path: string) => new Request(`http://localhost/api/lobby-characters/${path}`);
const upstream = vi.fn();

describe('大厅目录与按 id 取卡的代理', () => {
  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    upstream.mockReset().mockImplementation(async () => new Response('{"success":true}'));
    vi.stubGlobal('fetch', upstream);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const path = () => String(upstream.mock.calls.at(-1)?.[0]).split('/api/characters')[1];

  it('只转发认识的参数；榜单和按 id 取的卡缓存 60 秒，推荐和搜索不缓存', async () => {
    const board = await getDirectory(
      url('directory?sort=daily&zone=world&category=chunai&debug=1')
    );
    expect(path()).toBe('/directory?sort=daily&zone=world&category=chunai');
    expect(board.headers.get('Cache-Control')).toContain('s-maxage=60');

    const recommended = await getDirectory(url('directory?sort=recommended&seed=7'));
    expect(path()).toBe('/directory?sort=recommended&seed=7');
    expect(recommended.headers.get('Cache-Control')).toContain('no-store');

    const search = await getDirectory(
      url(`directory?sort=latest&q=${encodeURIComponent('海&岛')}`)
    );
    expect(path()).toBe(`/directory?sort=latest&q=${encodeURIComponent('海&岛')}`);
    expect(search.headers.get('Cache-Control')).toContain('no-store');

    const cards = await getCards(url(`cards?ids=${id}`));
    expect(path()).toBe(`/cards?ids=${id}`);
    expect(cards.headers.get('Cache-Control')).toContain('s-maxage=60');
  });

  it.each([
    'directory',
    'directory?sort=../../evil',
    'directory?sort=daily&zone=all',
    'directory?sort=daily&category=unknown',
    'cards',
    'cards?ids=not-an-id',
    `cards?ids=${Array(25).fill(id).join(',')}`,
  ])('不合法的 %s 直接拒绝，不打后端', async (bad) => {
    const response = await (bad.startsWith('cards') ? getCards : getDirectory)(url(bad));
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});
