import { describe, expect, it } from 'vitest';

import {
  claimReplyPreferenceGuide,
  claimReplyStyleExplainAuto,
  initReplyStyleExplainAuto,
} from './reply-preference-display';

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

describe('claimReplyPreferenceGuide', () => {
  it('only claims the guide on the first chat-page visit', () => {
    const storage = memoryStorage();

    expect(claimReplyPreferenceGuide(storage)).toBe(true);
    expect(claimReplyPreferenceGuide(storage)).toBe(false);
  });

  it('does not show the guide when persistence is unavailable', () => {
    expect(claimReplyPreferenceGuide(null)).toBe(false);
    expect(
      claimReplyPreferenceGuide({
        getItem: () => null,
        setItem: () => {
          throw new Error('storage unavailable');
        },
      })
    ).toBe(false);
  });
});

describe('reply style explanation auto-expand', () => {
  it('expands on the first two opens of a new device only', () => {
    const storage = memoryStorage();
    initReplyStyleExplainAuto(claimReplyPreferenceGuide(storage), storage);
    expect(claimReplyStyleExplainAuto(storage)).toBe(true);
    // 再次进入聊天页不会重置计数
    initReplyStyleExplainAuto(claimReplyPreferenceGuide(storage), storage);
    expect(claimReplyStyleExplainAuto(storage)).toBe(true);
    expect(claimReplyStyleExplainAuto(storage)).toBe(false);
  });

  it('never expands on a device that already saw the preference guide', () => {
    const storage = memoryStorage();
    claimReplyPreferenceGuide(storage);
    initReplyStyleExplainAuto(claimReplyPreferenceGuide(storage), storage);
    expect(claimReplyStyleExplainAuto(storage)).toBe(false);
  });

  it('does not expand when nothing was recorded or storage is unavailable', () => {
    expect(claimReplyStyleExplainAuto(memoryStorage())).toBe(false);
    expect(claimReplyStyleExplainAuto(null)).toBe(false);
  });
});
