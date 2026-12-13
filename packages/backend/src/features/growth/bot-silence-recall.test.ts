import { describe, expect, it, vi } from 'vitest';
import type { FastifyBaseLogger } from 'fastify';
import { EXP_BOT_SILENCE_RECALL_20261210_KEY } from '@miniapp/shared';

vi.mock('../../lib/db.js', () => ({ prisma: {} }));

import {
  buildSilenceRecallMessage,
  classifyTelegramSendFailure,
  isInQuietHoursCn,
  runBotSilenceRecallBatch,
  type RecallCandidate,
} from './bot-silence-recall.js';

function createFakeLog(): FastifyBaseLogger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    trace: vi.fn(),
    child: vi.fn(),
    silent: vi.fn(),
    level: 'info',
  } as unknown as FastifyBaseLogger;
}

const SAMPLE_RULE = {
  eligibleSince: '2026-12-10T04:00:00Z',
  params: {
    enabled: true,
    min_rounds: 5,
    max_rounds: 29,
    min_silence_hours: 4,
    max_account_age_hours: 60,
    quiet_start_minute_cn: 30,
    quiet_end_minute_cn: 510,
    max_sends_per_run: 50,
  },
};

const CANDIDATE_A: RecallCandidate = {
  user_id: '00000000-0000-4000-8000-000000000001',
  tg_id: '100001',
  character_id: '00000000-0000-4000-8000-0000000000aa',
  character_name: '林晚<测试>',
  rounds_at_trigger: 11,
  silence_minutes: 260,
};

const CANDIDATE_B: RecallCandidate = {
  user_id: '00000000-0000-4000-8000-000000000002',
  tg_id: '100002',
  character_id: '00000000-0000-4000-8000-0000000000bb',
  character_name: '苏清欢',
  rounds_at_trigger: 7,
  silence_minutes: 310,
};

describe('bot-silence-recall helpers', () => {
  it('detects Asia/Shanghai quiet hours 00:30–08:30 accurately', () => {
    // 00:29+08 = 16:29 UTC previous day -> active
    expect(isInQuietHoursCn(new Date('2026-12-09T16:29:00Z'))).toBe(false);
    // 00:30+08 = 16:30 UTC previous day -> quiet
    expect(isInQuietHoursCn(new Date('2026-12-09T16:30:00Z'))).toBe(true);
    // 08:29+08 = 00:29 UTC -> quiet
    expect(isInQuietHoursCn(new Date('2026-12-10T00:29:00Z'))).toBe(true);
    // 08:30+08 = 00:30 UTC -> active
    expect(isInQuietHoursCn(new Date('2026-12-10T00:30:00Z'))).toBe(false);
  });

  it('escapes HTML in character name and builds direct web_app URL', () => {
    const msg = buildSilenceRecallMessage('林晚<测试>', 'char-123', 'https://mijing.example.com/');
    expect(msg.text).toContain('<b>林晚&lt;测试&gt;</b>');
    expect(msg.text).not.toContain('小时');
    expect(msg.buttonText).toBe('继续和 林晚<测试> 聊 ›');
    expect(msg.webAppUrl).toBe('https://mijing.example.com/chat/char-123');
  });

  it('classifies 403 and 400 chat not found cleanly', () => {
    expect(classifyTelegramSendFailure(403, 'Forbidden: bot was blocked by the user')).toBe(
      'forbidden_403'
    );
    expect(classifyTelegramSendFailure(400, 'Bad Request: chat not found')).toBe('chat_not_found');
    expect(classifyTelegramSendFailure(429, 'Too Many Requests')).toBe('error');
  });
});

describe('runBotSilenceRecallBatch', () => {
  it('skips during quiet hours without querying candidates', async () => {
    const queryCandidates = vi.fn();
    const summary = await runBotSilenceRecallBatch(createFakeLog(), {
      botToken: 'test-token',
      now: () => new Date('2026-12-10T00:00:00Z'), // 08:00+08
      loadRule: async () => SAMPLE_RULE,
      queryCandidates,
    });
    expect(summary.skipped_reason).toBe('quiet_hours');
    expect(queryCandidates).not.toHaveBeenCalled();
  });

  it('holds out control, sends to treatment, and marks 403 unreachable', async () => {
    const claim = vi.fn().mockResolvedValue(true);
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        status: 'sent',
        messageId: 7788,
        errorCode: null,
        errorDetail: null,
      })
      .mockResolvedValueOnce({
        status: 'forbidden_403',
        messageId: null,
        errorCode: 403,
        errorDetail: "Forbidden: bot can't initiate conversation with a user",
      });
    const finalize = vi.fn().mockResolvedValue(undefined);
    const markForbidden = vi.fn().mockResolvedValue(undefined);

    const resolve = vi
      .fn()
      .mockResolvedValueOnce({
        experimentKey: EXP_BOT_SILENCE_RECALL_20261210_KEY,
        variant: 'control',
        params: { enabled: false },
        overridden: false,
      })
      .mockResolvedValueOnce({
        experimentKey: EXP_BOT_SILENCE_RECALL_20261210_KEY,
        variant: 'treatment',
        params: { enabled: true },
        overridden: false,
      })
      .mockResolvedValueOnce({
        experimentKey: EXP_BOT_SILENCE_RECALL_20261210_KEY,
        variant: 'treatment',
        params: { enabled: true },
        overridden: false,
      });

    const candidateC: RecallCandidate = {
      ...CANDIDATE_B,
      user_id: '00000000-0000-4000-8000-000000000003',
      tg_id: '100003',
    };

    const summary = await runBotSilenceRecallBatch(createFakeLog(), {
      botToken: 'test-token',
      frontendUrl: 'https://app.example.com',
      now: () => new Date('2026-12-10T06:00:00Z'), // 14:00+08
      loadRule: async () => SAMPLE_RULE,
      queryCandidates: async () => [CANDIDATE_A, CANDIDATE_B, candidateC],
      resolve,
      claim,
      send,
      finalize,
      markForbidden,
    });

    expect(summary.skipped_reason).toBeNull();
    expect(summary.candidates).toBe(3);
    expect(summary.control).toBe(1);
    expect(summary.sent).toBe(1);
    expect(summary.forbidden_403).toBe(1);
    expect(summary.failed).toBe(0);
    expect(send).toHaveBeenCalledTimes(2);
    expect(markForbidden).toHaveBeenCalledTimes(1);
    expect(markForbidden).toHaveBeenCalledWith(candidateC.user_id);
  });

  it('skips sending when another replica already claimed the delivery row', async () => {
    const send = vi.fn();
    const summary = await runBotSilenceRecallBatch(createFakeLog(), {
      botToken: 'test-token',
      now: () => new Date('2026-12-10T06:00:00Z'),
      loadRule: async () => SAMPLE_RULE,
      queryCandidates: async () => [CANDIDATE_A],
      resolve: async () => ({
        experimentKey: EXP_BOT_SILENCE_RECALL_20261210_KEY,
        variant: 'treatment',
        params: { enabled: true },
        overridden: false,
      }),
      claim: async () => false,
      send,
    });
    expect(send).not.toHaveBeenCalled();
    expect(summary.sent).toBe(0);
  });
});
