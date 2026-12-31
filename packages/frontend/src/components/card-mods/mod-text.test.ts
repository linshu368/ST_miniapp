import { describe, expect, it } from 'vitest';
import { newModTitle } from './mod-text';

describe('新建 MOD 自动起名', () => {
  const now = new Date(2026, 0, 5);
  it('带上当天日期', () => {
    expect(newModTitle([], now)).toBe('自定义 MOD - 2026-01-05');
  });
  it('同一天再做的不重名，中间空出来的接着用', () => {
    const first = '自定义 MOD - 2026-01-05';
    expect(newModTitle([first], now)).toBe(`${first} (2)`);
    expect(newModTitle([first, `${first} (2)`], now)).toBe(`${first} (3)`);
    expect(newModTitle([`${first} (2)`], now)).toBe(first);
  });
});
