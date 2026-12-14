import { describe, expect, it } from 'vitest';
import {
  PLAYER_ASSISTANT_HANDOFF_MARKER,
  partitionPlayerAssistantMessagesByTime,
} from '@miniapp/shared';
import type { PlayerAssistantUiMessage } from '@/stores/player-assistant-store';
import { shouldOfferPlayerHandoff, stripPlayerHandoffMarker } from './player-assistant-handoff';
import { resolvePlayerAssistantPage } from './route-scope';
import { formatStageDividerLabel, preparePlayerAssistantChatPayload } from './session-window';

describe('player-assistant route scope & immersion protection', () => {
  it('shows draggable FAB on lobby, chats list, and profile pages', () => {
    expect(resolvePlayerAssistantPage('/characters')).toEqual({ page: 'lobby', showFab: true });
    expect(resolvePlayerAssistantPage('/characters/')).toEqual({ page: 'lobby', showFab: true });
    expect(resolvePlayerAssistantPage('/chats')).toEqual({ page: 'chats', showFab: true });
    expect(resolvePlayerAssistantPage('/chats/')).toEqual({ page: 'chats', showFab: true });
    expect(resolvePlayerAssistantPage('/profile')).toEqual({ page: 'profile', showFab: true });
    expect(resolvePlayerAssistantPage('/profile/')).toEqual({ page: 'profile', showFab: true });
  });

  it('never shows FAB on chat rooms or support page while still mounting drawer for trigger buttons', () => {
    expect(resolvePlayerAssistantPage('/chat/char-123')).toEqual({ page: 'chat', showFab: false });
    expect(resolvePlayerAssistantPage('/chat/char-123/')).toEqual({ page: 'chat', showFab: false });
    expect(resolvePlayerAssistantPage('/profile/support')).toEqual({
      page: 'support',
      showFab: false,
    });
  });

  it('excludes creator routes, test chat, voice subpages, and other secondary pages', () => {
    expect(resolvePlayerAssistantPage('/chat/char-123/test')).toBeNull();
    expect(resolvePlayerAssistantPage('/chat/char-123/voice/msg-1')).toBeNull();
    expect(resolvePlayerAssistantPage('/creation')).toBeNull();
    expect(resolvePlayerAssistantPage('/creation/characters/new')).toBeNull();
    expect(resolvePlayerAssistantPage('/creation/characters/abc/edit')).toBeNull();
    expect(resolvePlayerAssistantPage('/profile/orders')).toBeNull();
    expect(resolvePlayerAssistantPage('/wishes')).toBeNull();
    expect(resolvePlayerAssistantPage('')).toBeNull();
    expect(resolvePlayerAssistantPage(null)).toBeNull();
  });
});

describe('player-assistant non-intrusive handoff policy', () => {
  const threeNormalRounds = [
    { role: 'user' as const, content: '怎么把角色回复调长一点？' },
    { role: 'assistant' as const, content: '可以在自定义里把回复长度调到偏长。' },
    { role: 'user' as const, content: '我的人设最多建几套？' },
    { role: 'assistant' as const, content: '最多可以建 10 套人设。' },
    { role: 'user' as const, content: '状态栏怎么让 AI 帮我改？' },
    { role: 'assistant' as const, content: '点工具箱里的状态栏，里面有免费 AI 修改按钮。' },
  ];

  it('never pops up transfer option during normal gameplay Q&A even after 3+ rounds', () => {
    expect(shouldOfferPlayerHandoff(threeNormalRounds)).toBe(false);
  });

  it('never offers transfer before 3 completed rounds even if user asks for human support', () => {
    expect(
      shouldOfferPlayerHandoff([
        { role: 'user', content: '我要转人工客服' },
        { role: 'assistant', content: `请先描述一下问题\n${PLAYER_ASSISTANT_HANDOFF_MARKER}` },
        { role: 'user', content: '我要找人工支持' },
        { role: 'assistant', content: `先排查一下\n${PLAYER_ASSISTANT_HANDOFF_MARKER}` },
      ])
    ).toBe(false);
  });

  it('quietly offers transfer after 3+ rounds when AI emits marker or user explicitly asks for human', () => {
    expect(
      shouldOfferPlayerHandoff([
        ...threeNormalRounds.slice(0, 4),
        { role: 'user', content: '我充值星尘半小时还没到账' },
        {
          role: 'assistant',
          content: `这种情况需要人工核查订单。\n${PLAYER_ASSISTANT_HANDOFF_MARKER}`,
        },
      ])
    ).toBe(true);

    expect(
      shouldOfferPlayerHandoff([
        ...threeNormalRounds.slice(0, 4),
        { role: 'user', content: '有没有人工在呀？' },
        { role: 'assistant', content: '好的，你可以直接点下方按钮跳转到人工支持页留言。' },
      ])
    ).toBe(true);
  });

  it('strips complete and partial streaming handoff markers before display', () => {
    expect(stripPlayerHandoffMarker(`排查完成。\n${PLAYER_ASSISTANT_HANDOFF_MARKER}`)).toBe(
      '排查完成。'
    );
    expect(stripPlayerHandoffMarker('排查完成。\n[[HANDOFF_AVAIL')).toBe('排查完成。');
  });
});

describe('player-assistant time-based stage partitioning', () => {
  const MIN = 60_000;
  const DAY = 24 * 60 * MIN;

  it('keeps all 15+ rounds intact when user continuously asks for 15 minutes without cutting at 10 rounds', () => {
    const start = 1_700_000_000_000;
    const msgs: PlayerAssistantUiMessage[] = [];
    for (let r = 0; r < 15; r += 1) {
      const ts = start + r * MIN;
      msgs.push({ id: `u-${r}`, role: 'user', content: `追问 #${r + 1}`, createdAt: ts });
      msgs.push({
        id: `a-${r}`,
        role: 'assistant',
        content: `解答 #${r + 1}`,
        createdAt: ts + 5_000,
      });
    }
    const now = start + 15 * MIN;
    msgs.push({ id: 'u-latest', role: 'user', content: '还是没解决，第16次追问', createdAt: now });

    const payload = preparePlayerAssistantChatPayload(msgs, undefined, now);
    expect(payload.messages).toHaveLength(31);
    expect(payload.messages[0]?.content).toBe('追问 #1');
    expect(payload.messages[30]?.content).toBe('还是没解决，第16次追问');
    expect(payload.stageDurationMinutes).toBe(15);
    expect(payload.earlierHistory).toBeUndefined();
  });

  it('isolates questions from days ago into lightweight earlierHistory while keeping current stage pure', () => {
    const now = 1_700_500_000_000;
    const tenDaysAgo = now - 10 * DAY;
    const threeDaysAgo = now - 3 * DAY;

    const msgs: PlayerAssistantUiMessage[] = [
      { id: 'old-expired', role: 'user', content: '十天前的陈旧问题', createdAt: tenDaysAgo },
      { id: 'u-3d', role: 'user', content: '三天前问：VIP 怎么签到？', createdAt: threeDaysAgo },
      {
        id: 'a-3d',
        role: 'assistant',
        content: `三天前答：在我的页面领。\n${PLAYER_ASSISTANT_HANDOFF_MARKER}`,
        createdAt: threeDaysAgo + 4_000,
      },
      { id: 'u-now', role: 'user', content: '今天新问题：角色总抢我话怎么破？', createdAt: now },
    ];

    const payload = preparePlayerAssistantChatPayload(msgs, undefined, now);
    expect(payload.messages).toEqual([
      { role: 'user', content: '今天新问题：角色总抢我话怎么破？' },
    ]);
    expect(payload.earlierHistory).toEqual([
      { role: 'user', content: '三天前问：VIP 怎么签到？', ageMinutes: 3 * 24 * 60 },
      { role: 'assistant', content: '三天前答：在我的页面领。', ageMinutes: 3 * 24 * 60 },
    ]);
    expect(payload.stageDurationMinutes).toBeUndefined();
  });

  it('treats idle history older than 30 minutes as finished earlier stage so stale handoff never pops up', () => {
    const now = 1_700_500_000_000;
    const twoDaysAgo = now - 2 * DAY;
    const staleRounds: PlayerAssistantUiMessage[] = [
      { id: '1', role: 'user', content: '问题1', createdAt: twoDaysAgo },
      { id: '2', role: 'assistant', content: '回答1', createdAt: twoDaysAgo + 2_000 },
      { id: '3', role: 'user', content: '问题2', createdAt: twoDaysAgo + 30_000 },
      { id: '4', role: 'assistant', content: '回答2', createdAt: twoDaysAgo + 32_000 },
      { id: '5', role: 'user', content: '找人工', createdAt: twoDaysAgo + 60_000 },
      { id: '6', role: 'assistant', content: '回答3', createdAt: twoDaysAgo + 62_000 },
    ];

    const partition = partitionPlayerAssistantMessagesByTime(staleRounds, now);
    expect(partition.currentStage).toHaveLength(0);
    expect(partition.earlierStage).toHaveLength(6);
    expect(shouldOfferPlayerHandoff(partition.currentStage)).toBe(false);
    expect(formatStageDividerLabel(twoDaysAgo + 62_000, now, now)).toContain('当前对话');
  });
});
