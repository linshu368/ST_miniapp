import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@miniapp/shared';

import { railSlotState, railWindowStart, turnAt, turnPreview } from './chat-scroll-rail-model';

function message(overrides: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'm',
    session_id: 's',
    turn_index: 1,
    role: 'assistant',
    revision: 0,
    content: '',
    status: 'complete',
    error_code: null,
    finish_reason: 'stop',
    model_id: 'model-1',
    created_at: '2026-12-08T00:00:00.000Z',
    ...overrides,
  };
}

describe('railWindowStart', () => {
  it('当前轮放在中间，两头贴边', () => {
    expect(railWindowStart(30, 64)).toBe(24);
    expect(railWindowStart(2, 64)).toBe(0);
    expect(railWindowStart(63, 64)).toBe(51);
  });

  it('不足 13 轮时窗口从头开始', () => {
    expect(railWindowStart(5, 8)).toBe(0);
  });
});

describe('turnAt', () => {
  const tops = [0, 300, 900, 1500];
  it('找最后一个位置不超过 y 的轮', () => {
    expect(turnAt(tops, 0)).toBe(0);
    expect(turnAt(tops, 899)).toBe(1);
    expect(turnAt(tops, 900)).toBe(2);
    expect(turnAt(tops, 99999)).toBe(3);
  });

  it('在第一轮上面也返回 0', () => {
    expect(turnAt(tops, -50)).toBe(0);
  });
});

describe('railSlotState', () => {
  it('选中格最显眼；窗口外还有轮次时，外侧两格变淡', () => {
    // 64 轮，窗口 [24, 36]，选中 30
    expect(railSlotState(6, 13, 24, 64, 30)).toBe('act');
    expect(railSlotState(0, 13, 24, 64, 30)).toBe('f2');
    expect(railSlotState(1, 13, 24, 64, 30)).toBe('f1');
    expect(railSlotState(12, 13, 24, 64, 30)).toBe('f2');
    expect(railSlotState(5, 13, 24, 64, 30)).toBe('');
  });

  it('窗口已经贴到最前面时，上端不变淡', () => {
    expect(railSlotState(0, 13, 0, 64, 3)).toBe('');
    expect(railSlotState(12, 13, 0, 64, 3)).toBe('f2');
  });
});

describe('turnPreview', () => {
  it('取这一轮用户原话和回复开头，去掉标记和选项块', () => {
    const messages = [
      message({ turn_index: 3, role: 'user', content: '  你还记得\n我第一次来吗 ' }),
      message({
        turn_index: 3,
        content: '**她**低头笑了一下。\n\n「当然。」\n[choices][choice]走近[/choice][/choices]',
      }),
      message({ turn_index: 4, role: 'user', content: '别的轮' }),
    ];
    expect(turnPreview(messages, 3)).toEqual({
      user: '你还记得 我第一次来吗',
      reply: '她低头笑了一下。 「当然。」',
    });
  });

  it('跳过已删除的消息', () => {
    const messages = [message({ turn_index: 2, role: 'user', content: '删了', deleted: true })];
    expect(turnPreview(messages, 2)).toEqual({ user: '', reply: '' });
  });
});
