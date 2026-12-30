import { describe, expect, it, vi } from 'vitest';
import {
  ADVANCED_CHAT_MAX_VISIBLE_CHARS,
  visibleCharLimit,
  CHAT_MAX_VISIBLE_CHARS,
} from '../generation/generation-stream.js';
import type { TurnScope } from './turn-scope.js';

const { buildGenerationRequest } = await import('./turn-execution.js');

const requestFor = (cardFormat: TurnScope['cardFormat']) =>
  buildGenerationRequest(
    {
      cardFormat,
      session: { id: 's', character_id: 'c' },
      turn: {},
      control: {},
    } as unknown as TurnScope,
    { messages: [], sampling: {} } as unknown as Parameters<typeof buildGenerationRequest>[1],
    undefined
  );

describe('单次回复的字数上限', () => {
  it('大世界卡放宽，纯文本卡不变', () => {
    expect(visibleCharLimit(requestFor('advanced'))).toBe(ADVANCED_CHAT_MAX_VISIBLE_CHARS);
    expect(visibleCharLimit(requestFor('simple'))).toBe(CHAT_MAX_VISIBLE_CHARS);
  });
});
