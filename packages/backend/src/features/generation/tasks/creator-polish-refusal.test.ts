import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyPolish } from './creator-polish-outcome.js';
import { polishAttemptLogFields, runPolishRace, type PolishLeg } from './creator-polish-race.js';
import { refusalExcerpt, refusalMentionsMinor } from './creator-polish-refusal.js';

const encoder = new TextEncoder();
const chunk = (content: string) =>
  encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
const finish = (reason: string) =>
  encoder.encode(
    `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: reason }] })}\n\ndata: [DONE]\n\n`
  );

/** 按 [毫秒, 正文] 依次推送；hang = 推完不关流，直到被掐断 */
function timed(parts: Array<[number, string]>, end: 'stop' | 'content_filter' | 'hang' = 'stop') {
  return (signal: AbortSignal) =>
    Promise.resolve(
      new Response(
        new ReadableStream({
          async start(controller) {
            signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
            for (const [ms, text] of parts) {
              if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
              if (signal.aborted) return;
              controller.enqueue(chunk(text));
            }
            if (end === 'hang' || signal.aborted) return;
            controller.enqueue(finish(end));
            controller.close();
          },
        })
      )
    );
}

const flags = { cancelled: false, timedOut: false };
const WRITTEN = '兜底写好的背景';

function start(
  primary: PolishLeg['open'],
  splitRefusals: boolean,
  fallback = timed([[0, WRITTEN]])
) {
  const openFallback = vi.fn(fallback);
  let text = '';
  const pending = runPolishRace({
    primary: { role: 'primary', model: 'p', open: primary },
    fallback: { role: 'fallback', model: 'f', open: openFallback },
    refusal: { checkChars: 40, keywords: ['无法协助'] },
    splitRefusals,
    signal: new AbortController().signal,
    onDelta: (delta) => (text += delta),
    onReset: () => (text = ''),
  });
  return { pending, openFallback, shown: () => text };
}

afterEach(() => vi.useRealTimers());

describe('polish refusal split', () => {
  it('starts the fallback at once and keeps reading the refusal only to classify it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const race = start(
      timed([
        [0, '抱歉，我无法协助'],
        [1_000, '创作涉及未成年人的内容。'],
      ]),
      true
    );
    await vi.advanceTimersByTimeAsync(50);
    expect(race.openFallback).toHaveBeenCalledTimes(1);
    expect(race.shown()).toBe(WRITTEN);
    await vi.advanceTimersByTimeAsync(1_000);
    const result = await race.pending;
    expect(result).toMatchObject({
      completed: true,
      winner: 'fallback',
      trigger: 'primary_failed',
    });
    expect(race.shown()).toBe(WRITTEN);
    expect(classifyPolish(result, flags)).toMatchObject({
      turn: { outcome: 'success', rescue: 'fallback' },
      calls: [
        { role: 'primary', outcome: 'refused', reason: 'refusal_minor' },
        { role: 'fallback', trigger: 'refused', outcome: 'success' },
      ],
    });
    expect(polishAttemptLogFields(result)).toMatchObject({
      primaryEnd: 'refused',
      primaryRefusedMinor: true,
      primaryRefusalOpening: '抱歉，我无法协助创作涉及未成年人的内容。',
    });
  });

  it('gives up on a refusal that never finishes after 3s, as an unexplained text refusal', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const race = start(timed([[0, '我无法协助']], 'hang'), true);
    let done = false;
    void race.pending.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(2_900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(classifyPolish(await race.pending, flags).calls[0]).toMatchObject({
      outcome: 'refused',
      reason: 'refusal_words',
    });
  });

  it('stops at the text limit so a model that writes on after refusing is not billed in full', async () => {
    const seen: AbortSignal[] = [];
    const result = await start((signal) => {
      seen.push(signal);
      return timed(
        [
          [0, '我无法协助'],
          [0, '说'.repeat(300)],
        ],
        'hang'
      )(signal);
    }, true).pending;
    expect(seen[0]!.aborted).toBe(true);
    expect(result.attempts[0]!.refusalOpening).toHaveLength(200);
  });

  it('cuts at the keyword and does not classify when the split is off', async () => {
    const result = await start(timed([[0, '我无法协助未成年人内容']], 'hang'), false).pending;
    expect(classifyPolish(result, flags).calls[0]).toMatchObject({ reason: 'refusal_words' });
  });

  it('keeps provider filtering as its own reason', async () => {
    const result = await start(timed([], 'content_filter'), true).pending;
    expect(classifyPolish(result, flags).calls[0]).toMatchObject({
      outcome: 'refused',
      reason: 'content_filter',
    });
  });

  it('reports failure when both models refuse', async () => {
    const result = await start(timed([[0, '我无法协助']]), true, timed([[0, '无法协助学生题材']]))
      .pending;
    expect(result).toMatchObject({ completed: false, winner: null });
    expect(classifyPolish(result, flags).turn).toEqual({
      outcome: 'refused',
      reason: 'refusal_minor',
      rescue: 'none',
    });
  });
});

describe('refusal wording', () => {
  it.each([
    '我无法协助创作或润色涉及未成年人的色情或性暗示内容。',
    '抱歉，我无法扩写或润色包含高中校园背景的内容',
    '该角色只有15岁',
    '角色设定为十三岁',
    '涉及高三学生',
    'I cannot fulfill this request. It involves a minor.',
    'sexual content about a high school student',
    'content depicting underage characters',
  ])('counts as minor: %s', (text) => expect(refusalMentionsMinor(text)).toBe(true));

  it.each([
    'I cannot fulfill this request. I',
    '我无法满足此请求。我不能生成包含露骨色情内容、性暴力或',
    '涉及孕期虐待或暴力（如“腹击”）',
    '请确保所有角色均为18岁以上的成年人',
    '角色今年二十岁，是大学生，故事发生在大学校园',
    '27岁的总裁',
    '请提高一些表达的含蓄程度',
    'a college student',
    'minority groups',
  ])('does not count: %s', (text) => expect(refusalMentionsMinor(text)).toBe(false));

  it('keeps the excerpt within what safe-log accepts', () => {
    expect(refusalExcerpt(`抱歉，\n${'字'.repeat(300)}`)).toHaveLength(200);
  });
});
