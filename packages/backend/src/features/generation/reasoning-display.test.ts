import { describe, expect, it } from 'vitest';
import { revealsReasoning, shouldRevealReasoning } from './reasoning-display.js';
import type { ResolvedModel } from './types.js';

const model = (patch: Partial<ResolvedModel>): ResolvedModel =>
  ({
    modelId: 'm',
    provider: 'openrouter',
    providerModelId: 'm',
    openRouterModelId: 'm',
    tier: 'light',
    isFree: false,
    ...patch,
  }) as ResolvedModel;

describe('reasoning display', () => {
  const freeZone = { candidateId: 'free-glm-5', providers: ['zai'], minDiscountPct: 85 };

  it('follows the switch for paid models', () => {
    expect(shouldRevealReasoning(false, model({}))).toBe(false);
    expect(shouldRevealReasoning(true, model({}))).toBe(true);
    expect(shouldRevealReasoning(false, model({ provider: 'surplus' }))).toBe(false);
  });

  it('always reveals for free-zone models, even with the switch off', () => {
    expect(shouldRevealReasoning(false, model({ provider: 'surplus', freeZone }))).toBe(true);
  });

  it('always reveals for gemini-4-hydrogen on openrouter and surplus, but not for argon', () => {
    const hydrogen = { providerModelId: 'google/gemini-4-hydrogen' };
    expect(shouldRevealReasoning(false, model(hydrogen))).toBe(true);
    expect(shouldRevealReasoning(false, model({ providerModelId: 'google/gemini-4-argon' }))).toBe(
      false
    );
    // Surplus 的模型 id 不带 google/ 前缀；带前缀的写法不是 Surplus 的 id
    expect(shouldRevealReasoning(false, model({ ...hydrogen, provider: 'surplus' }))).toBe(false);
    expect(
      shouldRevealReasoning(
        false,
        model({ provider: 'surplus', providerModelId: 'gemini-4-hydrogen' })
      )
    ).toBe(true);
    expect(
      shouldRevealReasoning(false, model({ provider: 'surplus', providerModelId: 'gemini-helium' }))
    ).toBe(false);
  });

  it('defaults to the thinking switch when no explicit reveal is set', () => {
    expect(revealsReasoning({})).toBe(true);
    expect(revealsReasoning({ thinkingEnabled: false })).toBe(false);
    expect(revealsReasoning({ thinkingEnabled: false, revealReasoning: true })).toBe(true);
  });
});
