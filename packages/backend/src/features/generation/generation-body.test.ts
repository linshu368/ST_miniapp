import { describe, expect, it } from 'vitest';
import { buildUpstreamBody } from './generation-body.js';
import type { GenerationRequest } from './types.js';

function sentMessages(provider: string, providerModelId: string, thinkingEnabled: boolean) {
  const request = {
    model: { provider, providerModelId, openRouterModelId: providerModelId },
    messages: [{ role: 'user', content: '你好' }],
    stream: true,
    promptCaching: true,
    thinkingEnabled,
  } as unknown as GenerationRequest;
  return buildUpstreamBody(request, null).messages;
}

describe('buildUpstreamBody 的「别先想」提示', () => {
  it('只加给 Surplus gemini-helium，而且只在没开思考时', () => {
    const plain = [{ role: 'user', content: '你好' }];
    expect(sentMessages('surplus', 'gemini-helium', false)).toEqual([
      { role: 'user', content: '你好\n\n直接输出正文，不要预先分析、规划或推理。' },
    ]);
    expect(sentMessages('surplus', 'gemini-helium', true)).toEqual(plain);
    expect(sentMessages('openrouter', 'google/gemini-helium', false)).toEqual(plain);
    expect(sentMessages('surplus', 'glm-5.3', false)).toEqual(plain);
  });
});
