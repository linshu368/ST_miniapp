import type { AssistCardModRequest } from '@miniapp/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../generation/tasks/status-bar-model.js', async () => ({
  ...(await vi.importActual<object>('../generation/tasks/status-model-error.js')),
  callStatusModel: vi.fn(),
}));
vi.mock('../../lib/db.js', () => ({}));
vi.mock('../creator/covers.js', () => ({}));
import { callStatusModel } from '../generation/tasks/status-bar-model.js';
import { modAssistMessages, readModAssist, runModAssist } from './assist.js';

const call = vi.mocked(callStatusModel);
const EMPTY = { system_prompt: '', pre_prompt: '', post_prompt: '' };
const request = (patch: Partial<AssistCardModRequest> = {}): AssistCardModRequest => ({
  ask: '节奏慢一点',
  earlier: [],
  current: EMPTY,
  ...patch,
});
const written = (system: string, pre = '', post = '') =>
  `<名称>慢节奏</名称>\n<系统提示词>\n${system}\n</系统提示词>\n<前置提示词>\n${pre}\n</前置提示词>\n<后置提示词>\n${post}\n</后置提示词>`;
const edit = (from: string, to: string) => `<<<<<<< 原文\n${from}\n=======\n${to}\n>>>>>>> 完`;
const run = (patch?: Partial<AssistCardModRequest>, signal = new AbortController().signal) =>
  runModAssist(request(patch), signal);
beforeEach(() => call.mockReset());

describe('说一句，帮写 MOD', () => {
  it('从头写：分到三个位置，顺手起个名字；台账记到自己的分类', async () => {
    call.mockResolvedValueOnce({
      content: written('一次只推进一小步。', '', '结尾停在角色的动作上。'),
      channel: 'primary',
      model: 'm',
    });
    const { data, report } = await run();
    expect(data).toEqual({
      title: '慢节奏',
      system_prompt: '一次只推进一小步。',
      pre_prompt: '',
      post_prompt: '结尾停在角色的动作上。',
    });
    expect(report).toMatchObject({ mode: 'whole', channel: 'primary' });
    expect(call.mock.calls[0]![2]).toMatchObject({ task: { lane: 'card_mod' } });
  });

  it('有内容时只改要改的，别的一个字不动，也不改名字', () => {
    const current = { ...EMPTY, system_prompt: '\n多写环境。\n少写心理。\n\n' };
    const added = edit('<后置提示词>', '<后置提示词>\n写 560 字左右。');
    expect(readModAssist(current, added)).toEqual({
      title: '',
      system_prompt: current.system_prompt,
      pre_prompt: '',
      post_prompt: '写 560 字左右。',
      edits: 1,
    });
    expect(readModAssist(current, edit('少写心理。', '不写心理。')).system_prompt).toBe(
      '多写环境。\n不写心理。'
    );
  });

  it.each([
    ['少一段', '<系统提示词>慢</系统提示词>'],
    ['什么都没写', written('')],
    ['把标记改没了', edit('<后置提示词>', '写短点'), { ...EMPTY, system_prompt: '慢' }],
    ['超过 3 万字', written('字'.repeat(30_001))],
  ])('%s就换兜底，都不行时不给半份', async (_, content, current = EMPTY) => {
    call.mockResolvedValue({ content, channel: 'primary', model: 'm' });
    const { data, report } = await run({ current });
    expect(data).toBeNull();
    expect(report.failures).toHaveLength(2);
  });

  it('模型说写不了就直接告诉玩家，不再换兜底', async () => {
    call.mockResolvedValueOnce({ content: 'REFUSE_MINOR\n', channel: 'primary', model: 'm' });
    await expect(run()).rejects.toMatchObject({ code: 'CARD_MOD_ASSIST_REFUSED' });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('改已有内容时，拒绝写在修改块里也算', async () => {
    const content = '<<<<<<< 原文\n一次一步。\n=======\nREFUSE_MINOR\n>>>>>>> 完';
    call.mockResolvedValueOnce({ content, channel: 'primary', model: 'm' });
    await expect(run({ current: { ...EMPTY, system_prompt: '一次一步。' } })).rejects.toMatchObject(
      { code: 'CARD_MOD_ASSIST_REFUSED' }
    );
  });

  it('用不到的位置写了「无」「…」，当空的', async () => {
    const content =
      '<名称>慢一点</名称><系统提示词>一次一步。</系统提示词><前置提示词>（无）</前置提示词><后置提示词>…</后置提示词>';
    call.mockResolvedValueOnce({ content, channel: 'primary', model: 'm' });
    expect((await run()).data).toEqual({
      title: '慢一点',
      system_prompt: '一次一步。',
      pre_prompt: '',
      post_prompt: '',
    });
  });

  it('从头写和接着改，给模型的说明不一样', () => {
    const fresh = modAssistMessages(request());
    expect(fresh.system).toContain('格式外不写任何字');
    expect(fresh.user).toBe('玩家这次说：节奏慢一点');
    const again = modAssistMessages(
      request({ earlier: ['多写环境'], current: { ...EMPTY, post_prompt: '写环境。' } })
    );
    expect(again.system).toContain('不要重写整份');
    expect(again.user).toContain('<后置提示词>\n写环境。\n</后置提示词>');
    expect(again.user).toContain('- 多写环境');
  });
});
