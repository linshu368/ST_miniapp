import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EXP_STARTER_CHIPS_20261207_KEY } from '@miniapp/shared';
import {
  clearFirstChatCaches,
  extractStarterTagline,
  FALLBACK_STARTER_CHIPS,
  generateStarterChips,
  parseStarterChipsPayload,
  resolveFirstChatExperiment,
} from './first-chat-experiment.js';

beforeEach(() => {
  clearFirstChatCaches();
});

describe('first-chat-experiment (2026-12-07-starter-chips)', () => {
  it('skips experiment RPC when user is not onboarding-eligible', async () => {
    const resolver = vi.fn();
    expect(await resolveFirstChatExperiment('u-1', false, resolver)).toMatchObject({
      mode: 'baseline',
    });
    expect(resolver).not.toHaveBeenCalled();
  });

  it('resolves control (3 turns), treatment (10 turns), default fallback (3 turns) and explicit baseline kill-switch', async () => {
    const control = vi.fn().mockResolvedValue({
      experimentKey: EXP_STARTER_CHIPS_20261207_KEY,
      variant: 'control',
      params: { mode: 'icebreaker', max_starter_turns: 3, quick_card_count: 0 },
      overridden: false,
    });
    expect(await resolveFirstChatExperiment('u-2', true, control)).toEqual({
      mode: 'icebreaker',
      maxStarterTurns: 3,
      quickCardCount: 0,
    });
    expect(control).toHaveBeenCalledWith('u-2', EXP_STARTER_CHIPS_20261207_KEY, expect.anything(), {
      persist: true,
    });

    const treatment = vi.fn().mockResolvedValue({
      experimentKey: EXP_STARTER_CHIPS_20261207_KEY,
      variant: 'treatment',
      params: { mode: 'icebreaker', max_starter_turns: 10, quick_card_count: 0 },
      overridden: false,
    });
    expect(await resolveFirstChatExperiment('u-3', true, treatment)).toEqual({
      mode: 'icebreaker',
      maxStarterTurns: 10,
      quickCardCount: 0,
    });

    const disabled = vi.fn().mockResolvedValue(null);
    expect(await resolveFirstChatExperiment('u-4', true, disabled)).toEqual({
      mode: 'icebreaker',
      maxStarterTurns: 3,
      quickCardCount: 0,
    });

    const killSwitch = vi.fn().mockResolvedValue({
      experimentKey: EXP_STARTER_CHIPS_20261207_KEY,
      variant: 'control',
      params: { mode: 'baseline' },
      overridden: false,
    });
    expect(await resolveFirstChatExperiment('u-5', true, killSwitch)).toMatchObject({
      mode: 'baseline',
    });
  });

  it('extracts a clean one-line tagline while skipping generic description headers', () => {
    expect(
      extractStarterTagline('**角色卡简介**\n\n师尊裴清跌落神坛的那一夜，你撞见了她的秘密。')
    ).toBe('师尊裴清跌落神坛的那一夜，你撞见了她的秘密。');
    expect(extractStarterTagline(null)).toBe('');
  });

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
