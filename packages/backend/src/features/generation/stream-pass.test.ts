import { describe, expect, it, vi } from 'vitest';
import { runStreamPass, type StreamPassInput } from './stream-pass.js';

const delta = (content: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

function upstream() {
  const encoder = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const cancelled = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    start(value) {
      controller = value;
    },
    cancel: cancelled,
  });
  return { body, cancelled, send: (text: string) => controller.enqueue(encoder.encode(text)) };
}

function run(body: ReadableStream<Uint8Array>, patch: Partial<StreamPassInput> = {}) {
  const shown: string[] = [];
  const pass = runStreamPass({
    body,
    signal: new AbortController().signal,
    outputCap: new AbortController().signal,
    generationId: null,
    onContent: (text) => shown.push(text),
    stallMs: null,
    refusal: { checkChars: 40, keywords: ['我不能写'] },
    ...patch,
  });
  return { pass, shown };
}

describe('命中拒答后旁听原因', () => {
  it('立刻返回命中那一刻的内容；后续只进 refusalText，不转发，够字数就断开', async () => {
    const source = upstream();
    const { pass, shown } = run(source.body, { refusalTail: { maxChars: 12, maxMs: 5_000 } });
    source.send(delta('这个我不能写'));
    const result = await pass;
    expect(result.end).toBe('refused');
    expect(result.result.content).toBe('这个我不能写');
    expect(source.cancelled).not.toHaveBeenCalled();

    source.send(delta('，她是初中生。'));
    await expect(result.refusalText).resolves.toBe('这个我不能写，她是初中生。');
    expect(source.cancelled).toHaveBeenCalled();
    expect(shown).toEqual(['这个我不能写']);
    expect(result.result.content).toBe('这个我不能写');
  });

  it('上游不再出字：到时限断开', async () => {
    const source = upstream();
    const { pass } = run(source.body, { refusalTail: { maxChars: 300, maxMs: 20 } });
    source.send(delta('这个我不能写'));
    await expect((await pass).refusalText).resolves.toBe('这个我不能写');
    expect(source.cancelled).toHaveBeenCalled();
  });

  it('不要求旁听：命中即断开', async () => {
    const source = upstream();
    const { pass } = run(source.body);
    source.send(delta('这个我不能写'));
    expect((await pass).end).toBe('refused');
    expect(source.cancelled).toHaveBeenCalled();
  });

  it('用户停止时旁听一起结束', async () => {
    const source = upstream();
    const stop = new AbortController();
    const { pass } = run(source.body, {
      signal: stop.signal,
      refusalTail: { maxChars: 300, maxMs: 60_000 },
    });
    source.send(delta('这个我不能写'));
    const result = await pass;
    stop.abort();
    await expect(result.refusalText).resolves.toBe('这个我不能写');
  });
});
