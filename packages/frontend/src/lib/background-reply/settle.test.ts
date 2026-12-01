import type { ChatMessage } from '@miniapp/shared';
import { describe, expect, it } from 'vitest';

import { pickReturnReply, type BackgroundReply } from '@/stores/background-reply-store';
import { isReplySettled, type ReplyTarget } from './settle';

const SESSION = 's-1';

function assistant(over: Partial<ChatMessage>): ChatMessage {
  return {
    id: 'a-1',
    session_id: SESSION,
    role: 'assistant',
    content: '',
    status: 'complete',
    turn_index: 3,
    revision: 1,
    request_id: 'r-1',
    ...over,
  } as ChatMessage;
}

const byRequest: ReplyTarget = {
  requestId: 'r-1',
  assistantMessageId: null,
  turnIndex: 3,
  revision: 1,
};

describe('isReplySettled', () => {
  it('waits while the target is still streaming or not yet persisted', () => {
    expect(isReplySettled([], SESSION, byRequest)).toBe(false);
    expect(isReplySettled([assistant({ status: 'streaming' })], SESSION, byRequest)).toBe(false);
  });

  it('treats complete, interrupted and failed the same: there is a result to look at', () => {
    for (const status of ['complete', 'interrupted', 'failed'] as const) {
      expect(isReplySettled([assistant({ status })], SESSION, byRequest)).toBe(true);
    }
  });

  it('matches the same turn only by this request (another device may write the same revision)', () => {
    const otherDevice = assistant({ request_id: 'r-2' });
    expect(isReplySettled([otherDevice], SESSION, byRequest)).toBe(false);
    const byId: ReplyTarget = { ...byRequest, requestId: undefined, assistantMessageId: 'a-9' };
    expect(isReplySettled([assistant({ id: 'a-9', request_id: 'x' })], SESSION, byId)).toBe(true);
  });

  it('without a target, settles once no assistant message is streaming', () => {
    expect(isReplySettled([assistant({ status: 'streaming' })], SESSION, null)).toBe(false);
    expect(isReplySettled([assistant({})], SESSION, null)).toBe(true);
  });
});

describe('pickReturnReply', () => {
  const reply = (sessionId: string, leftAt: number, readyAt: number | null): BackgroundReply => ({
    sessionId,
    returnHref: `/chat/c?session=${sessionId}`,
    target: null,
    leftAt,
    readyAt,
  });

  it('goes to the earliest result first, otherwise the last conversation left', () => {
    expect(pickReturnReply([reply('a', 1, null), reply('b', 2, null)])?.sessionId).toBe('b');
    expect(pickReturnReply([reply('a', 1, 9), reply('b', 2, 5)])?.sessionId).toBe('b');
    expect(pickReturnReply([])).toBeNull();
  });
});
