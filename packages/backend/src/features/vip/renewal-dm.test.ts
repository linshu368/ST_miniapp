import type { FastifyBaseLogger } from 'fastify';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/db.js', () => ({ prisma: {} }));

import {
  planCandidate,
  planRenewalDm,
  runVipRenewalDmBatch,
  type RenewalDmCandidate,
} from './renewal-dm.js';
import type { RenewalFreeZoneAccess } from './renewal-offer.js';
import type { TelegramSendResult } from '../growth/telegram-dm.js';

// 北京时间；2026-12-24、12-31 是周四。生产口径：周四 12:00 起 24 小时畅聊日
const bj = (local: string) => new Date(`${local}+08:00`).getTime();
const iso = (local: string) => new Date(bj(local)).toISOString();
const access: RenewalFreeZoneAccess = {
  vip_welcome_days: 5,
  vip_weekly: { weekday: 4, start_minute: 720, duration_minutes: 1440 },
};
const context = {
  config: { enabled: true, price_cents: 5288, free_chat_days: 6 },
  plan: { price_cents: 5888, bonus_credits: 3000 },
  access,
};

const plan = (
  validUntil: string,
  now: string,
  claimed: Array<'renewal_open' | 'vip_day' | 'last48'> = [],
  lastClaimed: string | null = null
) =>
  planRenewalDm({
    validUntilMs: bj(validUntil),
    vipDayStartMs: (() => {
      const u = bj(validUntil);
      // 测试里直接给出窗口里那次周四 12:00
      for (const thursday of ['2026-12-17', '2026-12-24', '2026-12-31']) {
        const start = bj(`${thursday}T12:00:00`);
        if (start + 24 * 3600_000 > u - 7 * 24 * 3600_000 && start < u) return start;
      }
      return null;
    })(),
    nowMs: bj(now),
    claimedKinds: claimed,
    lastClaimedAtMs: lastClaimed ? bj(lastClaimed) : null,
  });

describe('planRenewalDm', () => {
  // 周日 10:00 到期：周日开窗、周四畅聊日、周五最后 48 小时，三个日期都不同
  const sunday = '2026-12-27T10:00:00';

  it('sends the three messages on three different dates', () => {
    expect(plan(sunday, '2026-12-20T09:59:00')).toBeNull();
    expect(plan(sunday, '2026-12-20T10:00:00')).toBe('renewal_open');
    expect(plan(sunday, '2026-12-22T10:00:00', ['renewal_open'], '2026-12-20T10:00:00')).toBeNull();
    expect(plan(sunday, '2026-12-24T12:15:00', ['renewal_open'], '2026-12-20T10:00:00')).toBe(
      'vip_day'
    );
    expect(
      plan(sunday, '2026-12-25T10:00:00', ['renewal_open', 'vip_day'], '2026-12-24T12:15:00')
    ).toBe('last48');
    expect(
      plan(
        sunday,
        '2026-12-26T10:00:00',
        ['renewal_open', 'vip_day', 'last48'],
        '2026-12-25T10:00:00'
      )
    ).toBeNull();
  });

  it('never sends after expiry and skips missed earlier messages', () => {
    expect(plan(sunday, '2026-12-27T10:00:00')).toBeNull();
    // 任务停了一段：只发最近到点的那条
    expect(plan(sunday, '2026-12-25T11:00:00')).toBe('last48');
  });

  it('drops the last-48h message when it falls on the VIP day date', () => {
    // 周六 10:00 到期：最后 48 小时从周四 10:00 开始，和畅聊日同一天
    const saturday = '2026-12-26T10:00:00';
    expect(
      plan(saturday, '2026-12-24T10:30:00', ['renewal_open'], '2026-12-19T10:00:00')
    ).toBeNull();
    expect(plan(saturday, '2026-12-24T12:00:00', ['renewal_open'], '2026-12-19T10:00:00')).toBe(
      'vip_day'
    );
    expect(
      plan(saturday, '2026-12-25T09:00:00', ['renewal_open', 'vip_day'], '2026-12-24T12:00:00')
    ).toBeNull();
  });

  it('drops the window-open message when the window opens on the VIP day', () => {
    // 下周四 20:00 到期：窗口在本周四 20:00 打开，此刻就在畅聊日里
    const thursday = '2026-12-31T20:00:00';
    expect(plan(thursday, '2026-12-24T20:00:00')).toBe('vip_day');
    expect(plan(thursday, '2026-12-29T20:00:00', ['vip_day'], '2026-12-24T20:00:00')).toBe(
      'last48'
    );
  });

  it('holds a second message on the same Beijing date until tomorrow', () => {
    expect(plan(sunday, '2026-12-24T12:15:00', ['renewal_open'], '2026-12-24T09:00:00')).toBeNull();
  });
});

function candidate(validUntil: string, claimed: string[] = [], lastClaimed: string | null = null) {
  return {
    user_id: '11111111-1111-4111-8111-111111111111',
    tg_id: '10001',
    valid_until: iso(validUntil),
    claimed_kinds: claimed.length ? claimed : null,
    last_claimed_at: lastClaimed ? iso(lastClaimed) : null,
  } satisfies RenewalDmCandidate;
}

describe('planCandidate', () => {
  it('does not send a stale VIP-day message after the VIP day ended', () => {
    // 周二到期：最后 48 小时从周日开始；周六时最近到点的是周四畅聊日，但它已结束
    const stale = candidate('2026-12-29T10:00:00', ['renewal_open'], '2026-12-22T10:00:00');
    expect(planCandidate(stale, context, bj('2026-12-26T10:00:00'))).toBeNull();
    expect(planCandidate(stale, context, bj('2026-12-24T13:00:00'))?.kind).toBe('vip_day');
  });

  it('sends nothing when the renewal offer is off', () => {
    const open = candidate('2026-12-27T10:00:00');
    expect(
      planCandidate(
        open,
        { ...context, config: { ...context.config, enabled: false } },
        bj('2026-12-20T11:00:00')
      )
    ).toBeNull();
  });
});

function fakeLog() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as FastifyBaseLogger & {
    info: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };
}

describe('runVipRenewalDmBatch', () => {
  const sent: TelegramSendResult = {
    status: 'sent',
    messageId: 7,
    errorCode: null,
    errorDetail: null,
  };

  function deps(now: string, candidates: RenewalDmCandidate[]) {
    return {
      now: () => new Date(bj(now)),
      botToken: 'test-token',
      frontendUrl: 'https://app.example',
      readContext: vi.fn(async () => context),
      queryCandidates: vi.fn(async () => candidates),
      claim: vi.fn(async () => true),
      send: vi.fn(async (): Promise<TelegramSendResult> => sent),
      finalize: vi.fn(async () => undefined),
      markForbidden: vi.fn(async () => undefined),
    };
  }

  it('claims, sends with the VIP page button and records the result', async () => {
    const d = deps('2026-12-20T11:00:00', [candidate('2026-12-27T10:00:00')]);
    const summary = await runVipRenewalDmBatch(fakeLog(), d);
    expect(summary).toMatchObject({ candidates: 1, sent: 1, failed: 0, skipped_reason: null });
    expect(d.claim).toHaveBeenCalledWith({
      userId: '11111111-1111-4111-8111-111111111111',
      validUntil: iso('2026-12-27T10:00:00'),
      kind: 'renewal_open',
    });
    const [tgId, payload] = d.send.mock.calls[0] as unknown as [
      string,
      { text: string; buttonText: string; webAppUrl: string },
    ];
    expect(tgId).toBe('10001');
    expect(payload.webAppUrl).toBe('https://app.example/vip');
    expect(payload.buttonText).toBe('九折续费 ›');
    expect(payload.text).toContain('连续 8 天免费畅聊');
    expect(payload.text).toContain('省 600 星尘');
    expect(payload.text).not.toContain('52.88');
    expect(d.finalize).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'renewal_open', result: sent })
    );
  });

  it('does not send when another replica already claimed the message', async () => {
    const d = deps('2026-12-20T11:00:00', [candidate('2026-12-27T10:00:00')]);
    d.claim.mockResolvedValue(false);
    const summary = await runVipRenewalDmBatch(fakeLog(), d);
    expect(d.send).not.toHaveBeenCalled();
    expect(summary.sent).toBe(0);
  });

  it('marks 403 users unreachable and keeps going after a failure', async () => {
    const d = deps('2026-12-20T11:00:00', [
      candidate('2026-12-27T10:00:00'),
      { ...candidate('2026-12-27T09:00:00'), user_id: '22222222-2222-4222-8222-222222222222' },
    ]);
    d.send
      .mockResolvedValueOnce({
        status: 'forbidden_403',
        messageId: null,
        errorCode: 403,
        errorDetail: 'blocked',
      })
      .mockResolvedValueOnce({
        status: 'error',
        messageId: null,
        errorCode: null,
        errorDetail: 'timeout',
      });
    const log = fakeLog();
    const summary = await runVipRenewalDmBatch(log, d);
    expect(summary).toMatchObject({ forbidden_403: 1, failed: 1, sent: 0 });
    expect(d.markForbidden).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'vip.renewal_dm.send_failed', kind: 'renewal_open' }),
      expect.any(String)
    );
  });

  it('skips quiet hours, a disabled offer and a missing bot token without querying', async () => {
    const quiet = deps('2026-12-21T03:00:00', [candidate('2026-12-27T10:00:00')]);
    expect((await runVipRenewalDmBatch(fakeLog(), quiet)).skipped_reason).toBe('quiet_hours');
    expect(quiet.queryCandidates).not.toHaveBeenCalled();

    const off = deps('2026-12-20T11:00:00', [candidate('2026-12-27T10:00:00')]);
    off.readContext.mockResolvedValue({
      ...context,
      config: { ...context.config, enabled: false },
    });
    expect((await runVipRenewalDmBatch(fakeLog(), off)).skipped_reason).toBe('disabled');
    expect(off.queryCandidates).not.toHaveBeenCalled();

    const noToken = deps('2026-12-20T11:00:00', []);
    expect(
      (await runVipRenewalDmBatch(fakeLog(), { ...noToken, botToken: '' })).skipped_reason
    ).toBe('no_bot_token');
  });
});
