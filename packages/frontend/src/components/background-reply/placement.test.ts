import { describe, expect, it } from 'vitest';

import { pillPlacement } from './placement';

describe('pillPlacement', () => {
  it('sits above the bottom nav on primary pages', () => {
    for (const path of ['/characters', '/chats', '/novels', '/creation', '/profile']) {
      expect(pillPlacement(path)).toBe('nav');
    }
  });

  it('sits at the bottom of the novel reader', () => {
    expect(pillPlacement('/novels/abc/read')).toBe('reader');
  });

  it('stays off chat pages and secondary pages whose bottom holds a primary button', () => {
    for (const path of ['/chat/abc', '/vip', '/profile/recharge', '/creators/x', null]) {
      expect(pillPlacement(path)).toBeNull();
    }
  });
});
