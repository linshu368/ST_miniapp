import { describe, expect, it } from 'vitest';
import { DEFAULT_USER_DISPLAY_NAME } from '@miniapp/shared';

import { resolveEffectiveDisplayName, resolveStoryName } from './effective-display-name.js';

describe('resolveEffectiveDisplayName', () => {
  it('prefers custom display_name', () => {
    expect(
      resolveEffectiveDisplayName({
        display_name: '  路人甲  ',
        tg_first_name: 'Telegram',
        tg_username: 'tg_user',
      })
    ).toBe('路人甲');
  });

  it('falls back to Telegram first name, then username, then the default', () => {
    expect(
      resolveEffectiveDisplayName({
        display_name: null,
        tg_first_name: ' Alice ',
        tg_username: 'alice',
      })
    ).toBe('Alice');
    expect(
      resolveEffectiveDisplayName({
        display_name: '  ',
        tg_first_name: null,
        tg_username: 'alice',
      })
    ).toBe('alice');
    expect(
      resolveEffectiveDisplayName({
        display_name: null,
        tg_first_name: null,
        tg_username: null,
      })
    ).toBe(DEFAULT_USER_DISPLAY_NAME);
    expect(resolveEffectiveDisplayName(null)).toBe(DEFAULT_USER_DISPLAY_NAME);
  });
});

describe('resolveStoryName', () => {
  const names = { tg_first_name: ' Alice ', tg_username: 'alice' };

  it('故事名字优先，其次 TG first_name、username、默认', () => {
    expect(resolveStoryName(' 阿轩 ', names)).toBe('阿轩');
    expect(resolveStoryName(null, names)).toBe('Alice');
    expect(resolveStoryName('  ', { tg_first_name: null, tg_username: 'alice' })).toBe('alice');
    expect(resolveStoryName(undefined, null)).toBe(DEFAULT_USER_DISPLAY_NAME);
  });

  // 公开昵称同时是作者署名，不进入故事。
  it('不读 display_name', () => {
    expect(
      resolveStoryName(null, {
        tg_first_name: 'Alice',
        tg_username: null,
        display_name: '作者名',
      } as {
        tg_first_name: string | null;
        tg_username: string | null;
      })
    ).toBe('Alice');
  });
});
