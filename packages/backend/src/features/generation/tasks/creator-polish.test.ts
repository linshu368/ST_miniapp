import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CREATOR_POLISH_BACKGROUND_PROMPT_KEY,
  CREATOR_POLISH_OPENING_PROMPT_KEY,
  CreatorPolishRequestSchema,
  DEFAULT_CREATOR_POLISH_BACKGROUND_PROMPT,
  DEFAULT_CREATOR_POLISH_OPENING_PROMPT,
  emptyCharacterDraft,
  type ChatRecoveryConfig,
  type CreatorPolishEvent,
} from '@miniapp/shared';

const transport = vi.hoisted(() => ({ forward: vi.fn() }));
const recovery = vi.hoisted(() => ({ config: null as ChatRecoveryConfig | null }));
const promptConfig = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../../platform/runtime-config.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/runtime-config.js')>()),
  fetchRuntimeConfigEntryStrict: promptConfig.read,
}));
vi.mock('../upstream.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../upstream.js')>();
  return {
    ...original,
    forwardToUpstream: transport.forward,
    resolveProviderUpstream: (provider: string) => ({
      provider,
      url: 'https://example.invalid/stream',
      apiKey: 'test-only',
    }),
  };
});
const routing = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../platform/provider-routing.js', () => ({
  getProviderPreferencesForModel: routing.get,
}));
const ledger = vi.hoisted(() => ({ record: vi.fn() }));
vi.mock('../costs/polish-call-ledger.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../costs/polish-call-ledger.js')>()),
  recordPolishCalls: ledger.record,
}));
vi.mock('../chat-recovery-config.js', () => ({
  readChatRecoveryConfig: async () => recovery.config,
}));
import { streamCreatorPolish } from './creator-polish.js';
import { buildPolishMessages, planPolishModels, POLISH_MODELS } from './creator-polish-prompts.js';
import { polishAttemptLogFields } from './creator-polish-race.js';
import { classifyPolish } from './creator-polish-outcome.js';
import { polishCallRows } from '../costs/polish-call-ledger.js';
import { safeLogRecord } from '../../../platform/observability/safe-log.js';

const PRIMARY = 'x-ai/grok-4.20';
const FALLBACK = 'deepseek/deepseek-v4-flash';
const HYDROGEN = 'google/gemini-4-hydrogen';
const HELIUM = 'google/gemini-helium';

const input = {
  target: 'opening' as const,
  draft: {
    ...emptyCharacterDraft(),
    name: '林舟',
    backgroundFiles: [{ id: 'file1', name: '背景.txt', content: '完整参考资料：经营书店' }],
  },
};

const encoder = new TextEncoder();
const contentChunk = (content: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const thinkingChunk = (reasoning_content: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content } }] })}\n\n`;
const finishChunk = (finish: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\n`;

function sse(content: string, finish: string, done = true) {
  const bytes = encoder.encode(
    `${contentChunk(content)}${finishChunk(finish)}${done ? 'data: [DONE]\n\n' : ''}`
  );
  // Deliberately split inside UTF-8 characters, not only complete JSON chunks.
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let n = 0; n < bytes.length; n += 7) controller.enqueue(bytes.slice(n, n + 7));
        controller.close();
      },
    })
  );
}

/** 先出一段字，然后上游报错断开 */
function brokenAfter(content: string) {
  let sent = false;
  return new Response(
    new ReadableStream({
      // error() 会丢掉还在排队的块，Node 又会预读：先交出正文，过一会儿再报错
      async pull(controller) {
        if (sent) {
          await new Promise((resolve) => setTimeout(resolve, 10));
          controller.error(new Error('socket hang up'));
        } else controller.enqueue(encoder.encode(contentChunk(content)));
        sent = true;
      },
    })
  );
}

/** 先推一段思考，然后一直不出正文，直到请求被取消 */
function thinksThenSilent(signal: AbortSignal) {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(thinkingChunk('Planning the scene')));
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      },
    })
  );
}

/** 一直不出字，直到请求被取消 */
function silent(signal: AbortSignal) {
  return new Response(
    new ReadableStream({
      start(controller) {
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
      },
    })
  );
}

type Reply = Response | ((signal: AbortSignal) => Response);
function route(replies: Record<string, Reply>) {
  transport.forward.mockImplementation(async (request: { body: string; signal: AbortSignal }) => {
    const reply = replies[JSON.parse(request.body).model as string];
    if (!reply) throw new Error('unexpected model');
    return typeof reply === 'function' ? reply(request.signal) : reply;
  });
}

async function run(signal = new AbortController().signal, showThinking = false) {
  const events: CreatorPolishEvent[] = [];
  const result = await streamCreatorPolish(input, signal, (event) => events.push(event), {
    showThinking,
  });
  return { result, events, text: visibleText(events) };
}

/** 背景润色落进某个桶的一次：random 0 是 hydrogen 桶，0.99 是 helium 桶 */
function runBackground(draw: number) {
  const events: CreatorPolishEvent[] = [];
  const pending = streamCreatorPolish(
    { ...input, target: 'background' },
    new AbortController().signal,
    (event) => events.push(event),
    { models: planPolishModels('background', () => draw).models }
  );
  return { pending, events };
}
const runHydrogen = () => runBackground(0);

/** 按前端的处理方式拼出用户最终看到的文字（reset 清空） */
function visibleText(events: CreatorPolishEvent[]) {
  let text = '';
  for (const event of events) {
    if (event.type === 'reset') text = '';
    if (event.type === 'delta') text += event.text;
  }
  return text;
}

const models = () =>
  transport.forward.mock.calls.map((call) => JSON.parse(call[0].body).model as string);

beforeEach(() => {
  transport.forward.mockReset();
  recovery.config = null;
  promptConfig.read.mockReset();
  promptConfig.read.mockResolvedValue(null);
  routing.get.mockReset();
  routing.get.mockResolvedValue(null);
});
afterEach(() => vi.useRealTimers());

describe('creator polish transport and contracts', () => {
  it('keeps the selected model, all attachments, and returns decoded visible text', async () => {
    route({ [PRIMARY]: sse('一盏灯，照着归来的人。', 'stop') });
    const { result, events, text } = await run();
    expect(result).toMatchObject({
      completed: true,
      characters: '一盏灯，照着归来的人。'.length,
      winner: 'primary',
      trigger: null,
    });
    expect(events.at(-1)).toEqual({ type: 'done' });
    expect(text).toBe('一盏灯，照着归来的人。');
    expect(models()).toEqual([PRIMARY]);
    const call = transport.forward.mock.calls[0]![0];
    const request = JSON.parse(call.body);
    expect(request.messages[1].content).toContain('完整参考资料：经营书店');
    // 首发走 OpenRouter、关思考且不回传思考内容，和兜底同一套写法
    expect(call.provider).toBe('openrouter');
    expect(request.model).toBe(PRIMARY);
    expect(request.reasoning).toEqual({ enabled: false, exclude: true });
    expect(request.providers_blocked).toBeUndefined();
    expect(call.headers).toBeUndefined();
  });

  it('sends primary thinking separately before the text when the client asks for it', async () => {
    route({
      [PRIMARY]: new Response(
        `${thinkingChunk('Planning the scene. ')}${thinkingChunk('Adding a hook.')}${contentChunk('正文开始。')}${thinkingChunk('late')}${finishChunk('stop')}data: [DONE]\n\n`
      ),
    });
    const { result, events, text } = await run(undefined, true);
    expect(result).toMatchObject({ completed: true, winner: 'primary' });
    expect(text).toBe('正文开始。');
    // 正文开始后的思考不再转发，但计入字数
    expect(events.filter((event) => event.type !== 'done')).toEqual([
      { type: 'thinking', text: 'Planning the scene. ' },
      { type: 'thinking', text: 'Adding a hook.' },
      { type: 'delta', text: '正文开始。' },
    ]);
    expect(result.attempts[0]!.firstThinkingMs).not.toBeNull();
    expect(result.attempts[0]!.thinkingChars).toBe('Planning the scene. Adding a hook.late'.length);
  });

  it('records thinking but sends no thinking events to clients that did not ask', async () => {
    route({
      [PRIMARY]: new Response(
        `${thinkingChunk('Planning')}${contentChunk('正文开始。')}${finishChunk('stop')}data: [DONE]\n\n`
      ),
    });
    const { result, events, text } = await run();
    expect(text).toBe('正文开始。');
    expect(events.some((event) => event.type === 'thinking')).toBe(false);
    expect(result.attempts[0]).toMatchObject({ thinkingChars: 'Planning'.length });
  });

  it('preserves partial output when the model stops at the length limit', async () => {
    route({ [PRIMARY]: sse('已经生成的部分', 'length') });
    const { result, events } = await run();
    expect(result.completed).toBe(false);
    expect(events).toContainEqual({ type: 'delta', text: '已经生成的部分' });
    expect(events.at(-1)).toMatchObject({ type: 'error' });
    expect(models()).toEqual([PRIMARY]);
  });

  it('splits only background polishing between hydrogen and helium, opening stays on grok', () => {
    expect(planPolishModels('opening', () => 0)).toEqual({ models: POLISH_MODELS, bucket: null });
    expect(planPolishModels('background', () => 0.5)).toEqual({
      models: { ...POLISH_MODELS, primary: { provider: 'openrouter', model: HELIUM } },
      bucket: 'helium',
    });
    expect(planPolishModels('background', () => 0.49)).toEqual({
      models: { ...POLISH_MODELS, primary: { provider: 'openrouter', model: HYDROGEN } },
      bucket: 'hydrogen',
    });
  });

  it('calls hydrogen the way the flagship tier does, and leaves grok unrouted', async () => {
    const order = ['google-ai-studio', 'google-vertex'];
    routing.get.mockResolvedValue({ order, allow_fallbacks: true });
    route({
      [HYDROGEN]: new Response(
        `data: ${JSON.stringify({ id: 'gen-hydrogen-1', choices: [{ delta: { content: '背景正文。' } }] })}\n\n${finishChunk('stop')}data: [DONE]\n\n`
      ),
      [PRIMARY]: sse('背景正文。', 'stop'),
    });
    const result = await runHydrogen().pending;
    expect(result).toMatchObject({ completed: true, winner: 'primary' });
    expect(routing.get).toHaveBeenCalledExactlyOnceWith(HYDROGEN);
    const request = JSON.parse(transport.forward.mock.calls[0]![0].body);
    expect(request.model).toBe(HYDROGEN);
    expect(request.reasoning).toEqual({ effort: 'low', exclude: false });
    expect(request.provider).toEqual({ order, allow_fallbacks: true });
    expect(polishAttemptLogFields(result)).toMatchObject({
      primaryModel: HYDROGEN,
      primaryGenerationId: 'gen-hydrogen-1',
    });

    await run();
    expect(JSON.parse(transport.forward.mock.calls[1]![0].body)).not.toHaveProperty('provider');
    expect(routing.get).toHaveBeenCalledOnce();
  });

  it('calls helium like the flagship tier: minimal, hidden thinking, default routing', async () => {
    route({ [HELIUM]: sse('背景正文。', 'stop') });
    const result = await runBackground(0.99).pending;
    expect(result).toMatchObject({ completed: true, winner: 'primary' });
    const request = JSON.parse(transport.forward.mock.calls[0]![0].body);
    expect(request.model).toBe(HELIUM);
    expect(request.reasoning).toEqual({ effort: 'minimal', exclude: true });
    expect(request).not.toHaveProperty('provider');
    expect(routing.get).not.toHaveBeenCalled();
  });

  it('uses separate module instructions and rejects empty input or preset polishing', () => {
    expect(
      CreatorPolishRequestSchema.safeParse({ target: 'preset', draft: input.draft }).success
    ).toBe(false);
    expect(
      CreatorPolishRequestSchema.safeParse({ target: 'opening', draft: emptyCharacterDraft() })
        .success
    ).toBe(false);
    expect(buildPolishMessages('opening', input.draft).system).toContain('400—600字');
    expect(buildPolishMessages('background', input.draft).system).toContain('至少2500字');
    expect(buildPolishMessages('background', input.draft).prompt).toContain(
      '完整参考资料：经营书店'
    );
  });
});

describe('creator polish fallback', () => {
  it('falls back right away when the primary answers with an HTTP error', async () => {
    route({
      [PRIMARY]: new Response('busy', { status: 500 }),
      [FALLBACK]: sse('兜底写好的开场', 'stop'),
    });
    const { result, events, text } = await run();
    expect(result).toMatchObject({
      completed: true,
      winner: 'fallback',
      trigger: 'primary_failed',
    });
    expect(result.attempts.map((item) => [item.role, item.end])).toEqual([
      ['primary', 'http_error'],
      ['fallback', 'completed'],
    ]);
    expect(text).toBe('兜底写好的开场');
    expect(events.at(-1)).toEqual({ type: 'done' });
    // 兜底走 OpenRouter、关思考
    expect(transport.forward.mock.calls[1]![0].provider).toBe('openrouter');
    expect(JSON.parse(transport.forward.mock.calls[1]![0].body).reasoning).toEqual({
      enabled: false,
      exclude: true,
    });
  });

  it('starts the fallback after 8s without output and cancels the slower primary', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    route({ [PRIMARY]: silent, [FALLBACK]: sse('兜底准时出字', 'stop') });
    const pending = run();
    await vi.advanceTimersByTimeAsync(7_900);
    expect(models()).toEqual([PRIMARY]);
    await vi.advanceTimersByTimeAsync(200);
    const { result, text } = await pending;
    expect(result).toMatchObject({
      completed: true,
      winner: 'fallback',
      trigger: 'first_token_timeout',
    });
    expect(result.attempts[0]).toMatchObject({ role: 'primary', end: 'race_lost' });
    expect(text).toBe('兜底准时出字');
    // 两路都进成本台账：落败的首发记成没按时出字，成本补查才会按输入 token 粗估
    const recorded = ledger.record.mock.calls.at(-1)![0];
    expect(recorded).toMatchObject({ target: 'opening', result });
    expect(recorded.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(polishCallRows(result, recorded.models)).toMatchObject([
      {
        role: 'primary',
        provider: 'openrouter',
        model: PRIMARY,
        endReason: 'first_token_deadline',
      },
      { role: 'fallback', provider: 'openrouter', model: FALLBACK, endReason: 'completed' },
    ]);
  });

  it('does not let primary thinking hold off the 8s fallback', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    route({ [PRIMARY]: thinksThenSilent, [FALLBACK]: sse('兜底准时出字', 'stop') });
    const pending = run(undefined, true);
    await vi.advanceTimersByTimeAsync(7_900);
    expect(models()).toEqual([PRIMARY]);
    await vi.advanceTimersByTimeAsync(200);
    const { result, events, text } = await pending;
    expect(result).toMatchObject({ winner: 'fallback', trigger: 'first_token_timeout' });
    expect(events[0]).toEqual({ type: 'thinking', text: 'Planning the scene' });
    expect(text).toBe('兜底准时出字');
  });

  it('holds the fallback while hydrogen is thinking, so late text still comes from it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    route({
      [HYDROGEN]: () =>
        new Response(
          new ReadableStream({
            async start(controller) {
              await new Promise((resolve) => setTimeout(resolve, 7_000));
              controller.enqueue(encoder.encode(thinkingChunk('Planning the scene')));
              await new Promise((resolve) => setTimeout(resolve, 8_000));
              controller.enqueue(
                encoder.encode(
                  `${contentChunk('想好之后写的背景')}${finishChunk('stop')}data: [DONE]\n\n`
                )
              );
              controller.close();
            },
          })
        ),
    });
    const { pending, events } = runHydrogen();
    await vi.advanceTimersByTimeAsync(15_100);
    expect(await pending).toMatchObject({ completed: true, winner: 'primary', trigger: null });
    expect(models()).toEqual([HYDROGEN]);
    expect(visibleText(events)).toBe('想好之后写的背景');
  });

  it('gives hydrogen up at 23s when it only thinks, and at 8s when it does not even think', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    route({ [HYDROGEN]: thinksThenSilent, [FALLBACK]: sse('兜底写的背景', 'stop') });
    const thinking = runHydrogen();
    await vi.advanceTimersByTimeAsync(22_900);
    expect(models()).toEqual([HYDROGEN]);
    await vi.advanceTimersByTimeAsync(200);
    const result = await thinking.pending;
    expect(result).toMatchObject({ completed: true, winner: 'fallback' });
    expect(classifyPolish(result, { cancelled: false, timedOut: false }).calls).toMatchObject([
      { role: 'primary', outcome: 'timeout', reason: 'first_token_deadline' },
      { role: 'fallback', trigger: 'timeout', outcome: 'success' },
    ]);

    route({ [HYDROGEN]: silent, [FALLBACK]: sse('兜底写的背景', 'stop') });
    const quiet = runHydrogen();
    await vi.advanceTimersByTimeAsync(8_100);
    expect(await quiet.pending).toMatchObject({
      winner: 'fallback',
      trigger: 'first_token_timeout',
    });
  });

  it('hides a refusal and lets the fallback write instead', async () => {
    recovery.config = {
      fallback_first_token_ms: 3_000,
      interruption: { enabled: false, stall_ms: 3_000 },
      refusal: { enabled: false, check_chars: 20, keywords: ['无法协助'] },
    };
    route({
      [PRIMARY]: sse('抱歉，我无法协助完成这个请求。', 'stop'),
      [FALLBACK]: sse('兜底的开场白内容足够长，超过二十个字的检查范围', 'stop'),
    });
    const { result, events } = await run();
    expect(result).toMatchObject({
      completed: true,
      winner: 'fallback',
      trigger: 'primary_failed',
    });
    expect(result.attempts[0]).toMatchObject({ end: 'refused', refused: true });
    expect(events.some((event) => event.type === 'delta' && event.text.includes('无法协助'))).toBe(
      false
    );
  });

  it('clears the interrupted primary text and rewrites with the fallback', async () => {
    route({
      [PRIMARY]: brokenAfter('首发写到一半'),
      [FALLBACK]: sse('兜底重写的完整开场', 'stop'),
    });
    const { result, events, text } = await run();
    expect(result).toMatchObject({
      completed: true,
      winner: 'fallback',
      trigger: 'interrupted',
      characters: '兜底重写的完整开场'.length,
    });
    expect(events.map((event) => event.type)).toEqual(['delta', 'reset', 'delta', 'done']);
    expect(text).toBe('兜底重写的完整开场');
  });

  it('does not rewrite again when the fallback breaks after output', async () => {
    route({
      [PRIMARY]: new Response('busy', { status: 503 }),
      [FALLBACK]: brokenAfter('兜底写了一部分'),
    });
    const { result, events } = await run();
    expect(result.completed).toBe(false);
    expect(events.filter((event) => event.type === 'reset')).toHaveLength(0);
    expect(events.at(-1)).toEqual({
      type: 'error',
      message: '这次润色未完整完成，可以采用已有内容后继续编辑。',
    });
    expect(models()).toEqual([PRIMARY, FALLBACK]);
  });

  it('reports the provider error when both models fail before any output', async () => {
    route({
      [PRIMARY]: new Response('', { status: 500 }),
      [FALLBACK]: new Response('', { status: 429 }),
    });
    const { result, events } = await run();
    expect(result).toMatchObject({ completed: false, winner: null, characters: 0 });
    expect(events).toEqual([{ type: 'error', message: '模型暂时繁忙，请稍后再试。原稿已保留。' }]);
  });
});

it('includes selected server-side preset context without requiring client rule text', async () => {
  route({ [PRIMARY]: sse('新的开场内容', 'stop') });
  await streamCreatorPolish(
    { ...input, draft: { ...input.draft, selectedPresetIds: ['world-causality'] } },
    new AbortController().signal,
    () => undefined
  );
  const body = JSON.parse(transport.forward.mock.calls.at(-1)![0].body);
  expect(body.messages[1].content).toContain('鲜活世界的原则');
  expect(body.messages[1].content).toContain('完整参考资料：经营书店');
});

it('loads managed polish prompts per target and falls back safely on missing or invalid config', async () => {
  route({
    [PRIMARY]: sse('润色结果正文', 'stop'),
    [FALLBACK]: sse('兜底结果正文', 'stop'),
  });

  promptConfig.read.mockResolvedValueOnce({
    value: null,
    textValue: '  运营自定义背景润色提示词（纯虚构作品）  ',
    version: 4,
  });
  await streamCreatorPolish(
    { ...input, target: 'background' },
    new AbortController().signal,
    () => undefined
  );
  expect(promptConfig.read).toHaveBeenLastCalledWith(
    CREATOR_POLISH_BACKGROUND_PROMPT_KEY,
    expect.any(AbortSignal)
  );
  expect(JSON.parse(transport.forward.mock.calls.at(-1)![0].body).messages[0].content).toBe(
    '运营自定义背景润色提示词（纯虚构作品）'
  );

  promptConfig.read.mockResolvedValueOnce({
    value: null,
    textValue: '运营自定义开场白润色提示词',
    version: 2,
  });
  await streamCreatorPolish(
    { ...input, target: 'opening' },
    new AbortController().signal,
    () => undefined
  );
  expect(promptConfig.read).toHaveBeenLastCalledWith(
    CREATOR_POLISH_OPENING_PROMPT_KEY,
    expect.any(AbortSignal)
  );
  expect(JSON.parse(transport.forward.mock.calls.at(-1)![0].body).messages[0].content).toBe(
    '运营自定义开场白润色提示词'
  );

  promptConfig.read
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('db_timeout'))
    .mockResolvedValueOnce({ value: null, textValue: '   ', version: 5 });

  for (const target of ['background', 'background', 'opening'] as const) {
    await streamCreatorPolish({ ...input, target }, new AbortController().signal, () => undefined);
    expect(JSON.parse(transport.forward.mock.calls.at(-1)![0].body).messages[0].content).toBe(
      target === 'background'
        ? DEFAULT_CREATOR_POLISH_BACKGROUND_PROMPT
        : DEFAULT_CREATOR_POLISH_OPENING_PROMPT
    );
  }
});

describe('creator polish log fields', () => {
  it('flattens primary, race fallback and rewrite so safe-log keeps them', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // 首发先推思考、8.5 秒才出字（兜底已在 8 秒起、随后被取消），出字后断流，由兜底重写
    const primary = () =>
      new Response(
        new ReadableStream({
          async start(controller) {
            controller.enqueue(encoder.encode(thinkingChunk('Plan')));
            await new Promise((resolve) => setTimeout(resolve, 8_500));
            controller.enqueue(encoder.encode(contentChunk('首发写到一半的内容')));
            await new Promise((resolve) => setTimeout(resolve, 10));
            controller.error(new Error('socket hang up'));
          },
        })
      );
    let fallbackCalls = 0;
    route({
      [PRIMARY]: primary,
      [FALLBACK]: (signal) =>
        fallbackCalls++ === 0 ? silent(signal) : sse('兜底重写的完整开场', 'stop'),
    });
    const pending = run();
    await vi.advanceTimersByTimeAsync(9_000);
    const { result } = await pending;
    expect(result).toMatchObject({ winner: 'fallback', trigger: 'interrupted', completed: true });
    const fields = polishAttemptLogFields(result);
    expect(fields).toMatchObject({
      primaryModel: PRIMARY,
      primaryThinkingChars: 4,
      fallbackModel: FALLBACK,
      fallbackEnd: 'race_lost',
      rewriteModel: FALLBACK,
      rewriteEnd: 'completed',
    });
    expect(fields.primaryEnd).toBe(result.attempts[0]!.end);
    expect(fields.primaryFirstTokenMs).not.toBeNull();
    expect(fields.primaryFirstThinkingMs).not.toBeNull();
    // safe-log 会丢掉对象数组；拍平后的字段要原样留下（值为 null 的会被略去，缺失即 null）
    const logged = safeLogRecord({ event: 'creator.polish.finished', ...fields });
    for (const [key, value] of Object.entries(fields)) expect(logged[key] ?? null).toEqual(value);
    expect(logged).toMatchObject({ primaryModel: PRIMARY, rewriteEnd: 'completed' });
    expect(safeLogRecord({ attempts: result.attempts }).attempts).toBeUndefined();
  });

  it('leaves out the slots that never ran', () => {
    const fields = polishAttemptLogFields({
      trigger: null,
      attempts: [
        {
          role: 'primary',
          model: PRIMARY,
          httpStatus: 200,
          firstTokenMs: 9_000,
          firstThinkingMs: 4_000,
          thinkingChars: 900,
          end: 'completed',
          refused: false,
          refusalKeyword: null,
          refusalOpening: null,
          refusedMinor: false,
          generationId: null,
          dispatchedAt: 0,
          maxGapMs: 300,
        },
      ],
    });
    expect(Object.keys(fields).every((key) => key.startsWith('primary'))).toBe(true);
    expect(fields).toMatchObject({ primaryFirstTokenMs: 9_000, primaryEnd: 'completed' });
  });
});

describe('creator polish outcome metrics', () => {
  const flags = { cancelled: false, timedOut: false };
  const refusal = {
    fallback_first_token_ms: 3_000,
    interruption: { enabled: false, stall_ms: 3_000 },
    refusal: { enabled: false, check_chars: 20, keywords: ['无法协助'] },
  };

  it('counts a plain primary success once', async () => {
    route({ [PRIMARY]: sse('写好的开场', 'stop') });
    const { result } = await run();
    expect(classifyPolish(result, flags)).toEqual({
      turn: { outcome: 'success', reason: 'none', rescue: 'none' },
      calls: [
        {
          role: 'primary',
          trigger: 'none',
          outcome: 'success',
          reason: 'none',
        },
      ],
    });
  });

  it('keeps the user successful when the fallback covers a refused primary, and logs why', async () => {
    recovery.config = refusal;
    route({
      [PRIMARY]: sse('抱歉，\n我无法协助完成这个请求。', 'stop'),
      [FALLBACK]: sse('兜底的开场白内容足够长，超过二十个字的检查范围', 'stop'),
    });
    const { result } = await run();
    const { turn, calls } = classifyPolish(result, flags);
    expect(turn).toEqual({ outcome: 'success', reason: 'none', rescue: 'fallback' });
    expect(calls).toMatchObject([
      { role: 'primary', outcome: 'refused', reason: 'refusal_words' },
      { role: 'fallback', trigger: 'refused', outcome: 'success' },
    ]);
    const logged = safeLogRecord({
      event: 'creator.polish.finished',
      ...polishAttemptLogFields(result),
    });
    expect(logged.primaryRefusalKeyword).toBe('无法协助');
    expect(logged.primaryRefusalOpening).toMatch(/^抱歉， 我无法协助/);
    expect(logged).not.toHaveProperty('fallbackRefusalOpening');
  });

  it('counts truncation at the length limit as an interrupted user result', async () => {
    route({ [PRIMARY]: sse('已经生成的部分', 'length') });
    const { result } = await run();
    const { turn, calls } = classifyPolish(result, flags);
    expect(turn).toEqual({ outcome: 'interrupted', reason: 'length', rescue: 'none' });
    expect(calls).toMatchObject([{ role: 'primary', outcome: 'interrupted', reason: 'length' }]);
  });

  it('separates an interrupted primary from the rewrite that saved it', async () => {
    route({
      [PRIMARY]: brokenAfter('首发写到一半'),
      [FALLBACK]: sse('兜底重写的完整开场', 'stop'),
    });
    const { result } = await run();
    const { turn, calls } = classifyPolish(result, flags);
    expect(turn).toEqual({ outcome: 'success', reason: 'none', rescue: 'rewrite' });
    expect(calls).toMatchObject([
      { role: 'primary', outcome: 'interrupted' },
      { role: 'rewrite', trigger: 'interrupted', outcome: 'success' },
    ]);
  });

  it('blames the last failing call when both models fail', async () => {
    route({
      [PRIMARY]: new Response('', { status: 503 }),
      [FALLBACK]: new Response('', { status: 429 }),
    });
    const { result } = await run();
    const { turn, calls } = classifyPolish(result, flags);
    expect(turn).toEqual({ outcome: 'error', reason: 'http_429', rescue: 'none' });
    expect(calls).toMatchObject([
      { role: 'primary', outcome: 'error', reason: 'http_5xx' },
      { role: 'fallback', trigger: 'error', outcome: 'error', reason: 'http_429' },
    ]);
  });

  it('counts a slow primary as a timeout and ignores a fallback that was not used', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    route({ [PRIMARY]: silent, [FALLBACK]: sse('兜底准时出字', 'stop') });
    const slow = run();
    await vi.advanceTimersByTimeAsync(8_100);
    expect(classifyPolish((await slow).result, flags).calls).toMatchObject([
      { role: 'primary', outcome: 'timeout', reason: 'first_token_deadline' },
      { role: 'fallback', trigger: 'timeout', outcome: 'success' },
    ]);

    route({
      [PRIMARY]: () =>
        new Response(
          new ReadableStream({
            async start(controller) {
              await new Promise((resolve) => setTimeout(resolve, 8_500));
              controller.enqueue(
                encoder.encode(
                  `${contentChunk('首发还是先写出来了')}${finishChunk('stop')}data: [DONE]\n\n`
                )
              );
              controller.close();
            },
          })
        ),
      [FALLBACK]: silent,
    });
    const late = run();
    await vi.advanceTimersByTimeAsync(9_000);
    const { turn, calls } = classifyPolish((await late).result, flags);
    expect(turn).toMatchObject({ outcome: 'success', rescue: 'none' });
    expect(calls).toMatchObject([{ role: 'primary', outcome: 'success' }]);
    expect(calls).toHaveLength(1);
  });

  it('skips a user stop but counts the total deadline, which reads as cancelled too', async () => {
    const abort = new AbortController();
    route({ [PRIMARY]: silent });
    const pending = run(abort.signal);
    await new Promise((resolve) => setTimeout(resolve, 10));
    abort.abort();
    const { result } = await pending;
    expect(classifyPolish(result, { cancelled: true, timedOut: false })).toEqual({
      turn: null,
      calls: [],
    });
    expect(classifyPolish(result, { cancelled: false, timedOut: true }).turn).toEqual({
      outcome: 'timeout',
      reason: 'total_deadline',
      rescue: 'none',
    });
  });
});
