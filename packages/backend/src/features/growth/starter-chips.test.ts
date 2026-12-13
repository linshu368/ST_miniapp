import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearStarterChipsCache,
  FALLBACK_STARTER_CHIPS,
  generateStarterChips,
  parseStarterChipsPayload,
} from './starter-chips.js';

beforeEach(() => {
  clearStarterChipsCache();
});

describe('starter chips', () => {
  it('parses fenced JSON chips and caches opening chips per character', async () => {
    expect(
      parseStarterChipsPayload(
        '```json\n{"chips":["1. 握住她的手腕压低声音","2. 挑眉反问她的秘密","3. 退后一步静观其变"]}\n```'
      )
    ).toEqual(['握住她的手腕压低声音', '挑眉反问她的秘密', '退后一步静观其变']);

    const callUpstream = vi
      .fn()
      .mockResolvedValue(
        JSON.stringify({ chips: ['凑近低声追问', '笑着递上茶杯', '转身合上房门'] })
      );
    const first = await generateStarterChips(
      {
        characterId: '11111111-1111-4111-8111-111111111111',
        messageId: 'msg-a',
        turnIndex: 0,
        characterName: '裴清',
        assistantText: '她垂下眼睫，指尖微微发颤。',
      },
      { callUpstream }
    );
    const second = await generateStarterChips(
      {
        characterId: '11111111-1111-4111-8111-111111111111',
        messageId: 'msg-b',
        turnIndex: 0,
        characterName: '裴清',
        assistantText: '她垂下眼睫，指尖微微发颤。',
      },
      { callUpstream }
    );
    expect(first).toEqual(['凑近低声追问', '笑着递上茶杯', '转身合上房门']);
    expect(second).toEqual(first);
    expect(callUpstream).toHaveBeenCalledTimes(1);
  });

  it('falls back safely when upstream fails or returns invalid JSON', async () => {
    const boom = vi.fn().mockRejectedValue(new Error('timeout'));
    const chips = await generateStarterChips(
      {
        characterId: '22222222-2222-4222-8222-222222222222',
        messageId: 'msg-err',
        turnIndex: 1,
        characterName: '苏婉晴',
        assistantText: '客厅里一时静了下来。',
      },
      { callUpstream: boom }
    );
    expect(chips).toEqual([...FALLBACK_STARTER_CHIPS]);
  });
});
