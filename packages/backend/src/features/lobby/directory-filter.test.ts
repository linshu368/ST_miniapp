import { describe, expect, it } from 'vitest';
import { filterLobbyDirectory } from './directory-filter.js';

const card = (
  id: string,
  patch: Partial<Parameters<typeof filterLobbyDirectory>[0][number]> = {}
) => ({
  id,
  name: '样例',
  description: '',
  creator: '作者',
  tags: [] as unknown,
  creation: null as { card_format: string } | null,
  ...patch,
});
const ids = (cards: { id: string }[]) => cards.map(({ id }) => id);

describe('大厅目录筛选', () => {
  it('分区只留自己的卡；不给分区就都要', () => {
    const cards = [
      card('text'),
      card('simple', { creation: { card_format: 'simple' } }),
      card('world', { creation: { card_format: 'advanced' } }),
    ];
    expect(ids(filterLobbyDirectory(cards, { zone: 'character' }))).toEqual(['text', 'simple']);
    expect(ids(filterLobbyDirectory(cards, { zone: 'world' }))).toEqual(['world']);
    expect(filterLobbyDirectory(cards, {})).toHaveLength(3);
  });

  it('分类按归并后的标签筛，保持原来的顺序', () => {
    const cards = [
      card('b', { tags: ['校花'] }),
      card('none', { tags: null }),
      card('a', { tags: ['#校园 '] }),
    ];
    expect(ids(filterLobbyDirectory(cards, { category: 'xiaoyuan' }))).toEqual(['b', 'a']);
  });

  it('搜索按命中程度排，同分保持原来的顺序，字段缺失也不报错', () => {
    const cards = [
      card('desc', { description: '海边的 Moon 小镇' }),
      card('author', { creator: 'moonlight' }),
      card('tag-part', { tags: ['moonrise'] }),
      card('tag', { tags: ['Moon'] }),
      card('part-2', { name: '看 moon' }),
      card('part-1', { name: '另一个 moon' }),
      card('prefix', { name: 'Moon River' }),
      card('exact', { name: 'MOON' }),
      card('miss', { tags: null, description: null as unknown as string }),
    ];
    expect(ids(filterLobbyDirectory(cards, { q: 'Moon' }))).toEqual([
      'exact',
      'prefix',
      'part-2',
      'part-1',
      'tag',
      'tag-part',
      'author',
      'desc',
    ]);
  });
});
