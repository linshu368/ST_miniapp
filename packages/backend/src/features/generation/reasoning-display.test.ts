import { describe, expect, it } from 'vitest';
import { alwaysRevealsReasoning, revealsReasoning } from './reasoning-display.js';

describe('reasoning display', () => {
  it('recognizes gemini-4-hydrogen on openrouter and surplus only', () => {
    const check = (provider: 'openrouter' | 'surplus', providerModelId: string) =>
      alwaysRevealsReasoning({ provider, providerModelId });
    expect(check('openrouter', 'google/gemini-4-hydrogen')).toBe(true);
    expect(check('surplus', 'gemini-4-hydrogen')).toBe(true);
    // Surplus 的模型 id 不带 google/ 前缀；带前缀的写法不是 Surplus 的 id
    expect(check('surplus', 'google/gemini-4-hydrogen')).toBe(false);
    expect(check('openrouter', 'google/gemini-4-argon')).toBe(false);
    expect(check('surplus', 'gemini-helium')).toBe(false);
  });

  it('defaults to the thinking switch when no explicit reveal is set', () => {
    expect(revealsReasoning({})).toBe(true);
    expect(revealsReasoning({ thinkingEnabled: false })).toBe(false);
    expect(revealsReasoning({ thinkingEnabled: false, revealReasoning: true })).toBe(true);
  });
});
