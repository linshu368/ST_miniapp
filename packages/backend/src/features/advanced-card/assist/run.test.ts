import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyAdvancedCardContent, type AssistAdvancedCardRequest } from '@miniapp/shared';

vi.mock('../../generation/tasks/status-bar-model.js', async () => ({
  ...(await vi.importActual<object>('../../generation/tasks/status-model-error.js')),
  callStatusModel: vi.fn(),
}));
import { callStatusModel, StatusModelError } from '../../generation/tasks/status-bar-model.js';
import { assistMessages, replyTags } from './prompt.js';
import { runCardAssist } from './run.js';

const call = vi.mocked(callStatusModel);
const reply = (content: string, channel: 'primary' | 'fallback') => ({
  content,
  channel,
  model: `${channel}-model`,
});
const EDIT = '<<<<<<< 原文\ncolor: red\n=======\ncolor: blue\n>>>>>>> 完';
const card = emptyAdvancedCardContent();
card.info = { ...card.info, title: '雾港', summary: '等船' };
card.prompt = { ...card.prompt, system_prompt: '秘密人设', jailbreak_prompt: '秘密破甲' };
const request = (patch: Partial<AssistAdvancedCardRequest> = {}): AssistAdvancedCardRequest => ({
  target: 'css',
  ask: '字改成蓝色',
  earlier: [],
  issues: [],
  current: 'p { color: red; }',
  ...patch,
});
const run = (patch?: Partial<AssistAdvancedCardRequest>, signal = new AbortController().signal) =>
  runCardAssist(card, request(patch), signal);

beforeEach(() => call.mockReset());

describe('说一句就改', () => {
  it('首发改成就不再调兜底；台账记到大世界卡自己的分类', async () => {
    call.mockResolvedValueOnce(reply(EDIT, 'primary'));
    const { content, report } = await run();
    expect(content).toBe('p { color: blue; }');
    expect(report).toMatchObject({ channel: 'primary', mode: 'edit', edits: 1, failures: [] });
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0]![2]).toMatchObject({
      task: { lane: 'card_look', runId: report.runId },
    });
  });

  it.each([
    ['对不上原文', () => Promise.resolve(reply('改好了', 'primary')), 'primary:no_edits'],
    [
      '超时',
      () => Promise.reject(new StatusModelError('first_token_timeout', 'primary')),
      'primary:first_token_timeout',
    ],
  ])('首发%s就换兜底', async (_, first, failure) => {
    call.mockImplementationOnce(first).mockResolvedValueOnce(reply(EDIT, 'fallback'));
    const { content, report } = await run();
    expect(content).toBe('p { color: blue; }');
    expect(report).toMatchObject({ channel: 'fallback', failures: [failure] });
  });

  it('两路都没改成：不给内容；作者离开了就不再调兜底', async () => {
    call.mockResolvedValue(reply('抱歉', 'primary'));
    expect(await run()).toMatchObject({
      content: null,
      report: { failures: ['primary:no_edits', 'fallback:no_edits'], cancelled: false },
    });
    call.mockReset();
    const left = new AbortController();
    call.mockImplementationOnce(async () => {
      left.abort();
      throw new StatusModelError('timeout', 'primary');
    });
    expect(await run({}, left.signal)).toMatchObject({
      content: null,
      report: { cancelled: true },
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('新写的整页色值换算成对话页的格式；作者自己用十六进制写的卡照原样', async () => {
    const answer = '<<<<<<< 原文\ncolor: red\n=======\n--card: #ffffff\n>>>>>>> 完';
    call.mockResolvedValue(reply(answer, 'primary'));
    expect((await run()).content).toBe('p { --card: 0 0% 100%; }');
    const own = 'a { --primary: #cc0000; } p { color: red; }';
    expect((await run({ current: own })).content).toBe(
      'a { --primary: #cc0000; } p { --card: #ffffff; }'
    );
  });

  it('发给模型的内容：不带人设、破甲词，只带回复里的标签名', () => {
    const withTags = {
      ...card,
      prompt: { ...card.prompt, output_format: '<details class="fog open">机密剧情</details>' },
    };
    expect(replyTags(withTags)).toEqual(['details.fog.open']);
    for (const target of ['guide', 'css'] as const) {
      const { system, user } = assistMessages(withTags, request({ target }));
      expect(system + user).not.toMatch(/秘密|机密/);
      expect(user).toContain('字改成蓝色');
    }
    expect(assistMessages(card, request({ current: ' ' })).system).toContain('```css');
  });
});
