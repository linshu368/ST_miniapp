import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPromptPresets, withPromptPreset, writePromptPresets } from './prompt-presets';

const account = vi.hoisted(() => ({ id: 'a' }));
vi.mock('@/lib/auth/session', () => ({ accountScope: () => account.id }));

describe('人设预设', () => {
  const stored = new Map<string, string>();
  const setItem = vi.fn((key: string, value: string) => void stored.set(key, value));
  beforeEach(() => {
    stored.clear();
    account.id = 'a';
    setItem.mockClear();
    vi.stubGlobal('window', {
      localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('按账号分开存，同名的换成新内容并排到最前', () => {
    const presets = withPromptPreset([{ name: '通用', content: '一' }], {
      name: '长篇',
      content: '二',
    });
    expect(writePromptPresets(withPromptPreset(presets, { name: '通用', content: '三' }))).toBe(
      true
    );
    expect(readPromptPresets()).toEqual([
      { name: '通用', content: '三' },
      { name: '长篇', content: '二' },
    ]);
    account.id = 'b';
    expect(readPromptPresets()).toEqual([]);
  });

  it('存的内容坏了当作没有，存不下时说一声', () => {
    writePromptPresets([]);
    stored.set([...stored.keys()][0]!, '{坏的');
    expect(readPromptPresets()).toEqual([]);
    stored.set([...stored.keys()][0]!, '[null,{"name":"缺内容"},{"name":"好","content":""}]');
    expect(readPromptPresets()).toEqual([{ name: '好', content: '' }]);
    setItem.mockImplementationOnce(() => {
      throw new Error('QuotaExceeded');
    });
    expect(writePromptPresets([])).toBe(false);
  });
});
