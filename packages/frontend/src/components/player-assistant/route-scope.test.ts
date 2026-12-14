import { describe, expect, it } from 'vitest';
import { PLAYER_ASSISTANT_HANDOFF_MARKER } from '@miniapp/shared';
import { shouldOfferPlayerHandoff, stripPlayerHandoffMarker } from './player-assistant-handoff';
import { resolvePlayerAssistantPage } from './route-scope';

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
