import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSurplusReasoningRejections,
  getSurplusReasoningParameters,
  isSurplusReasoningRejection,
  learnSurplusReasoningRejection,
  noteSurplusReasoningRejected,
  surplusReasoningAccepted,
  surplusReasoningBody,
  withDirectOutputHint,
} from './surplus-reasoning.js';
import {
  getProviderModelDirectory,
  getCachedSurplusModelDirectory,
} from '../../../platform/model-provider-directory.js';

vi.mock('../../../platform/model-provider-directory.js', () => ({
  getProviderModelDirectory: vi.fn(),
  getCachedSurplusModelDirectory: vi.fn(),
}));
const model = {
  provider: 'surplus' as const,
  id: 'vendor/model',
  name: 'Model',
  description: null,
  context_length: null,
  prompt_usd_per_token: 0,
  completion_usd_per_token: 0,
  status: 'available' as const,
  raw_status_label: null,
};
const directory = {
  provider: 'surplus' as const,
  fetched_at: '2026-11-10T00:00:00.000Z',
  stale: false,
};

describe('getSurplusReasoningParameters', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    [true, 'medium'],
    [false, 'none'],
  ] as const)(
    'maps the thinking switch (%s) to effort %s in the declared spelling',
    async (enabled, effort) => {
      vi.mocked(getProviderModelDirectory).mockResolvedValue({
        ...directory,
        models: [{ ...model, supported_parameters: ['reasoning_effort', 'include_reasoning'] }],
      });
      await expect(getSurplusReasoningParameters('vendor/model', enabled)).resolves.toEqual({
        parameters: { reasoning_effort: effort },
        supportedParameters: ['reasoning_effort', 'include_reasoning'],
        requestedEnabled: enabled,
        control: 'effort',
        reason: 'effort_mapped',
      });
    }
  );

  it('prefers the reasoning object when the model declares it', async () => {
    vi.mocked(getProviderModelDirectory).mockResolvedValue({
      ...directory,
      models: [{ ...model, supported_parameters: ['reasoning', 'reasoning_effort'] }],
    });
    await expect(getSurplusReasoningParameters('vendor/model', false)).resolves.toMatchObject({
      parameters: { reasoning: { effort: 'none' } },
      control: 'effort',
    });
  });

  it('sends nothing for models that declare no reasoning control', async () => {
    vi.mocked(getProviderModelDirectory).mockResolvedValue({ ...directory, models: [model] });
    await expect(getSurplusReasoningParameters('unknown', true)).resolves.toMatchObject({
      parameters: {},
      control: 'unavailable',
      reason: 'unsupported',
    });
  });

  it('still sends the object form when the directory is unavailable; Surplus drops it if unsupported', async () => {
    vi.mocked(getProviderModelDirectory).mockRejectedValue(new Error('directory unavailable'));
    await expect(getSurplusReasoningParameters('vendor/model', false)).resolves.toMatchObject({
      parameters: { reasoning: { effort: 'none' } },
      requestedEnabled: false,
      control: 'effort',
      reason: 'directory_unavailable',
    });
  });

  it('does not fetch on cached-only diagnosis, whether the existing cache is cold or warm', async () => {
    vi.mocked(getCachedSurplusModelDirectory).mockReturnValue(null);
    await expect(
      getSurplusReasoningParameters('vendor/model', true, { cachedOnly: true })
    ).resolves.toMatchObject({
      reason: 'directory_unavailable',
    });
    vi.mocked(getCachedSurplusModelDirectory).mockReturnValue({
      ...directory,
      models: [{ ...model, supported_parameters: ['reasoning'] }],
    });
    await expect(
      getSurplusReasoningParameters('vendor/model', false, { cachedOnly: true })
    ).resolves.toMatchObject({
      supportedParameters: ['reasoning'],
      control: 'effort',
    });
    expect(getProviderModelDirectory).not.toHaveBeenCalled();
  });
});

describe('surplusReasoningBody', () => {
  const base = {
    parameters: {},
    requestedEnabled: true,
    control: 'effort' as const,
    reason: 'effort_mapped' as const,
  };

  it('follows the switch of the current turn, not the prepared default', () => {
    const resolution = { ...base, supportedParameters: ['reasoning'] };
    expect(surplusReasoningBody(resolution, true)).toEqual({ reasoning: { effort: 'medium' } });
    expect(surplusReasoningBody(resolution, false)).toEqual({ reasoning: { effort: 'none' } });
  });

  it('sends low instead of none for gemini-4-hydrogen, which cannot turn thinking off', () => {
    const resolution = { ...base, supportedParameters: ['reasoning'] };
    expect(surplusReasoningBody(resolution, false, 'venice', 'gemini-4-hydrogen')).toEqual({
      reasoning: { effort: 'low' },
    });
    expect(surplusReasoningBody(resolution, true, 'venice', 'gemini-4-hydrogen')).toEqual({
      reasoning: { effort: 'medium' },
    });
  });

  it('sends minimal instead of none for gemini-helium, whose sellers reject none with 400', () => {
    const resolution = { ...base, supportedParameters: ['reasoning'] };
    expect(surplusReasoningBody(resolution, false, 'venice', 'gemini-helium')).toEqual({
      reasoning: { effort: 'minimal' },
    });
    expect(surplusReasoningBody(resolution, true, 'venice', 'gemini-helium')).toEqual({
      reasoning: { effort: 'medium' },
    });
  });

  it('adds nothing when there is no resolution or no control', () => {
    expect(surplusReasoningBody(undefined, false)).toEqual({});
    expect(
      surplusReasoningBody({ ...base, control: 'unavailable', supportedParameters: [] }, false)
    ).toEqual({});
  });
});

describe('strict upstream providers', () => {
  const resolution = {
    parameters: {},
    supportedParameters: ['reasoning'],
    requestedEnabled: true,
    control: 'effort' as const,
    reason: 'effort_mapped' as const,
  };
  const rejection = JSON.stringify({
    error: {
      code: 'request_rejected',
      message:
        '{"object":"error","message":{"detail":[{"type":"extra_forbidden","loc":["body","reasoning"],"msg":"Extra inputs are not permitted"}]}}',
    },
  });

  beforeEach(() => clearSurplusReasoningRejections());

  it('sends reasoning to mistral (Surplus adapts it since 2026-11-27) until a rejection is learned', () => {
    expect(surplusReasoningBody(resolution, false, 'mistral')).toEqual({
      reasoning: { effort: 'none' },
    });
    noteSurplusReasoningRejected('mistral');
    expect(surplusReasoningBody(resolution, true, 'mistral')).toEqual({});
  });

  it('recognizes the reasoning rejection and only that', () => {
    expect(isSurplusReasoningRejection(400, rejection)).toBe(true);
    expect(isSurplusReasoningRejection(404, rejection)).toBe(false);
    expect(isSurplusReasoningRejection(400, '{"error":{"code":"request_rejected"}}')).toBe(false);
  });

  it('learns a rejecting provider from a 400 and stops sending reasoning to it for a while', async () => {
    const response = new Response(rejection, { status: 400 });
    await learnSurplusReasoningRejection(response, 'novel-provider');
    expect(await response.text()).toBe(rejection);
    expect(surplusReasoningBody(resolution, false, 'novel-provider')).toEqual({});
    expect(surplusReasoningAccepted('novel-provider', Date.now() + 7 * 60 * 60 * 1000)).toBe(true);
    noteSurplusReasoningRejected('other', 0);
    expect(surplusReasoningAccepted('other', 1)).toBe(false);
  });
});

describe('withDirectOutputHint', () => {
  const messages = [
    { role: 'system', content: '角色卡' },
    { role: 'user', content: '上一轮' },
    { role: 'assistant', content: '回复' },
    { role: 'user', content: '本轮输入' },
  ];

  it('asks gemini-helium for direct output only on the last user message', () => {
    const sent = withDirectOutputHint(messages, 'gemini-helium', false);
    expect(sent.slice(0, -1)).toEqual(messages.slice(0, -1));
    expect(sent.at(-1)!.content).toBe('本轮输入\n\n直接输出正文，不要预先分析、规划或推理。');
    // 历史和落库用的是原消息，不能被改
    expect(messages.at(-1)!.content).toBe('本轮输入');
  });

  it('leaves the request alone when the user turned thinking on, or for other models', () => {
    expect(withDirectOutputHint(messages, 'gemini-helium', true)).toBe(messages);
    expect(withDirectOutputHint(messages, 'gemini-4-hydrogen', false)).toBe(messages);
  });
});
