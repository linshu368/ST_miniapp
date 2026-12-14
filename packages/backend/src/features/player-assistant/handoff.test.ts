import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PLAYER_ASSISTANT_HANDOFF_MARKER,
  PLAYER_ASSISTANT_HANDOFF_NOTICE,
  countPlayerAssistantCompletedRounds,
  type PlayerAssistantChatMessage,
} from '@miniapp/shared';

const mocks = vi.hoisted(() => ({
  callCsService: vi.fn(),
}));

vi.mock('../../lib/cs-service.js', () => ({
  callCsService: mocks.callCsService,
}));

import {
  PlayerAssistantHandoffError,
  deriveHandoffClientMsgId,
  formatPlayerHandoffSupportBody,
  handoffPlayerAssistantToSupport,
  resetPlayerAssistantHandoffStateForTest,
} from './handoff.js';
import { formatPlayerAssistantSessionTimeline } from './prompt.js';

function makeRounds(rounds: number): PlayerAssistantChatMessage[] {
  const result: PlayerAssistantChatMessage[] = [];
  for (let i = 1; i <= rounds; i += 1) {
    result.push({ role: 'user', content: `第 ${i} 轮提问：怎么把回复调得更合胃口？` });
    result.push({ role: 'assistant', content: `第 ${i} 轮回答：可以去自定义里填写手写要求。` });
  }
  return result;
}

describe('player-assistant human support handoff', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetPlayerAssistantHandoffStateForTest();
    mocks.callCsService.mockResolvedValue({ status: 201, data: { id: 'cs-msg-1' } });
  });

  afterEach(() => {
    resetPlayerAssistantHandoffStateForTest();
  });

  it('counts completed user->assistant rounds accurately without being fooled by spam', () => {
    expect(countPlayerAssistantCompletedRounds([])).toBe(0);
    expect(
      countPlayerAssistantCompletedRounds([
        { role: 'user', content: '连发1' },
        { role: 'user', content: '连发2' },
        { role: 'user', content: '连发3' },
        { role: 'assistant', content: '回复一次' },
      ])
    ).toBe(1);
    expect(countPlayerAssistantCompletedRounds(makeRounds(3))).toBe(3);
  });

  it('rejects handoff before 3 completed rounds', async () => {
    await expect(
      handoffPlayerAssistantToSupport({
        userId: 'user-1',
        request: {
          handoff_id: '11111111-1111-4111-8111-111111111111',
          messages: makeRounds(2),
        },
      })
    ).rejects.toMatchObject({
      status: 400,
      code: 'HANDOFF_ROUNDS_INSUFFICIENT',
    });
    expect(mocks.callCsService).not.toHaveBeenCalled();
  });

  it('sends transcript + direct_assign ops to CS platform and deduplicates retries', async () => {
    const handoffId = '22222222-2222-4222-8222-222222222222';
    const request = {
      handoff_id: handoffId,
      messages: makeRounds(3),
      note: '充值星尘后余额还没刷新',
      pageContext: {
        page: 'chat' as const,
        pathname: '/chat/char-99',
        modelLabel: '标准引擎主力',
        driveModeLabel: '共创推进',
      },
    };

    const first = await handoffPlayerAssistantToSupport({ userId: 'user-1', request });
    expect(first.deduplicated).toBe(false);
    expect(first.rounds).toBe(3);
    expect(first.data).toEqual({
      transferred: true,
      notice: PLAYER_ASSISTANT_HANDOFF_NOTICE,
      support_path: '/profile/support',
    });
    expect(first.data.notice).toContain('定期时间段在线');

    expect(mocks.callCsService).toHaveBeenCalledTimes(1);
    const [method, endpoint, payload] = mocks.callCsService.mock.calls[0]!;
    expect(method).toBe('POST');
    expect(endpoint).toBe('/internal/app/users/user-1/messages');
    expect(payload.client_msg_id).toBe(deriveHandoffClientMsgId(handoffId));
    expect(payload.direct_assign).toEqual({
      role: 'ops',
      reason: expect.stringContaining('3 轮'),
    });
    expect(payload.body).toContain('【AI玩法助手 · 转人工支持】');
    expect(payload.body).toContain('充值星尘后余额还没刷新');
    expect(payload.body).toContain('标准引擎主力');
    expect(payload.body).toContain('第 1 轮提问');
    expect(payload.body).toContain('第 3 轮回答');

    // 同 handoff_id 重试应幂等命中去重缓存，不再重复呼叫客服系统
    const retry = await handoffPlayerAssistantToSupport({ userId: 'user-1', request });
    expect(retry.deduplicated).toBe(true);
    expect(mocks.callCsService).toHaveBeenCalledTimes(1);
  });

  it('caps formatted support transcript within 4000 chars while preserving first and latest turns', () => {
    const longMessages: PlayerAssistantChatMessage[] = [];
    for (let i = 1; i <= 18; i += 1) {
      longMessages.push({
        role: 'user',
        content: `提问#${i}：${'我想排查一下这个问题到底出在哪儿'.repeat(18)}`,
      });
      longMessages.push({
        role: 'assistant',
        content: `回复#${i}：${'这是非常详细的排查建议与操作步骤'.repeat(18)}`,
      });
    }
    const body = formatPlayerHandoffSupportBody({
      messages: [
        ...longMessages,
        {
          role: 'assistant',
          content: `仍未解决可提交人工支持。\n${PLAYER_ASSISTANT_HANDOFF_MARKER}`,
        },
      ],
      note: '麻烦人工客服帮忙看一下',
      pageContext: { page: 'chats', pathname: '/chats' },
    });
    expect(body.length).toBeLessThanOrEqual(4000);
    expect(body).toContain('对话列表页（/chats）');
    expect(body).toContain('提问#1：');
    expect(body).toContain('中间部分对话已省略');
    expect(body).not.toContain(PLAYER_ASSISTANT_HANDOFF_MARKER);
  });

  it('enforces hourly rate limit and propagates upstream CS failure', async () => {
    for (let i = 1; i <= 6; i += 1) {
      await handoffPlayerAssistantToSupport({
        userId: 'user-rate',
        request: {
          handoff_id: `33333333-3333-4333-8333-33333333330${i}`,
          messages: makeRounds(3),
        },
      });
    }

    await expect(
      handoffPlayerAssistantToSupport({
        userId: 'user-rate',
        request: {
          handoff_id: '33333333-3333-4333-8333-333333333307',
          messages: makeRounds(3),
        },
      })
    ).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });

    mocks.callCsService.mockResolvedValueOnce({ status: 502, data: null });
    await expect(
      handoffPlayerAssistantToSupport({
        userId: 'user-err',
        request: {
          handoff_id: '44444444-4444-4444-8444-444444444444',
          messages: makeRounds(3),
        },
      })
    ).rejects.toBeInstanceOf(PlayerAssistantHandoffError);
  });

  it('formats session timeline to highlight prolonged unsolved issues and demote multi-day history', () => {
    const timeline = formatPlayerAssistantSessionTimeline({
      messages: [
        ...makeRounds(4),
        { role: 'user', content: '按你说的改了还是复读，已经试了十多分钟了' },
      ],
      stageDurationMinutes: 14,
      earlierHistory: [
        { role: 'user', content: '签到星尘在哪里看？', ageMinutes: 3 * 24 * 60 },
        { role: 'assistant', content: '在底部我的页面查看。', ageMinutes: 3 * 24 * 60 },
      ],
    });

    expect(timeline).toContain('连续追问约 14 分钟');
    expect(timeline).toContain('不要重复前文已建议过但未见效的步骤');
    expect(timeline).toContain('[3天前] 玩家：签到星尘在哪里看？');
    expect(timeline).toContain('仅供轻量背景参考');
  });
});
