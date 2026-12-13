import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyBaseLogger } from 'fastify';
import type { BioLinkConfig } from '@miniapp/shared';

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  bot: vi.fn(),
  candidates: vi.fn(),
  code: vi.fn(),
  bio: vi.fn(),
  accrue: vi.fn(),
  upsertState: vi.fn(),
}));
vi.mock('./config.js', () => ({ readBioLinkConfig: mocks.config }));
vi.mock('../../lib/telegram-links.js', () => ({
  resolveTelegramBotUsername: mocks.bot,
  resolveMiniappShortName: () => 'app',
}));
vi.mock('./repository.js', () => ({
  listScanCandidates: mocks.candidates,
  ensureOwnInviteCode: mocks.code,
  accrueDailyReward: mocks.accrue,
  upsertBioLinkState: mocks.upsertState,
}));
vi.mock('./telegram-bio.js', () => ({ readTelegramBio: mocks.bio }));

const { runBioLinkDailyScan } = await import('./daily-scan.js');

const CONFIG: BioLinkConfig = {
  enabled: true,
  daily_credits: 30,
  cap_days: 3,
  monthly_credits: 900,
  intro_text: '秘境AI',
  prompt: { enabled: true, min_account_age_days: 7, max_shows: 2, min_interval_hours: 24 },
  tutorial: { ios: [], android: [] },
};
const NOW = Date.parse('2026-12-11T04:00:00Z');
const log = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
} as unknown as FastifyBaseLogger;

const alwaysAcquire = async <T>(work: () => Promise<T>) => ({
  acquired: true as const,
  value: await work(),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config.mockResolvedValue(CONFIG);
  mocks.bot.mockResolvedValue('MIJINGAI_bot');
  mocks.candidates.mockResolvedValue([]);
  mocks.code.mockResolvedValue('AB12CD34');
  mocks.accrue.mockResolvedValue({ status: 'accrued', addedCredits: 30, pendingCredits: 30 });
  mocks.upsertState.mockResolvedValue(undefined);
});

describe('runBioLinkDailyScan', () => {
  it('配置关闭或锁忙时直接跳过', async () => {
    mocks.config.mockResolvedValue(null);
    expect((await runBioLinkDailyScan(log, { acquireLease: alwaysAcquire })).skippedReason).toBe(
      'disabled'
    );

    mocks.config.mockResolvedValue(CONFIG);
    const busy = await runBioLinkDailyScan(log, {
      acquireLease: async () => ({ acquired: false }),
    });
    expect(busy.skippedReason).toBe('lock_busy');
    expect(mocks.candidates).not.toHaveBeenCalled();
  });

  it('按用户结果分流：挂着进池、删链冻结、读不到记状态、故障不推进日期', async () => {
    mocks.candidates.mockResolvedValue([
      { userId: 'u-1', tgId: '101' },
      { userId: 'u-2', tgId: '102' },
      { userId: 'u-3', tgId: '103' },
      { userId: 'u-4', tgId: '104' },
    ]);
    mocks.bio
      .mockResolvedValueOnce({ kind: 'ok', bio: 'hi t.me/MIJINGAI_bot?startapp=inv_AB12CD34' })
      .mockResolvedValueOnce({ kind: 'ok', bio: '已经删了' })
      .mockResolvedValueOnce({ kind: 'unreadable' })
      .mockResolvedValueOnce({ kind: 'unknown', reason: 'network' });

    const summary = await runBioLinkDailyScan(log, {
      nowMs: NOW,
      paceMs: 0,
      acquireLease: alwaysAcquire,
    });

    expect(summary).toMatchObject({
      scanned: 4,
      accrued: 1,
      removed: 1,
      unreadable: 1,
      unknown: 1,
      failed: 0,
      stoppedOnRateLimit: false,
    });
    expect(mocks.accrue).toHaveBeenCalledTimes(1);
    expect(mocks.accrue).toHaveBeenCalledWith('u-1', '2026-12-11', 30, 90);
    expect(mocks.upsertState).toHaveBeenCalledWith(
      'u-1',
      'linked',
      '2026-12-11',
      new Date(NOW).toISOString()
    );
    expect(mocks.upsertState).toHaveBeenCalledWith(
      'u-2',
      'removed',
      '2026-12-11',
      new Date(NOW).toISOString()
    );
    expect(mocks.upsertState).toHaveBeenCalledWith(
      'u-3',
      'unreadable',
      '2026-12-11',
      new Date(NOW).toISOString()
    );
    expect(mocks.upsertState).toHaveBeenCalledTimes(3);
  });

  it('遇到 Telegram 429 立即中止本轮并打 warn', async () => {
    mocks.candidates.mockResolvedValue([
      { userId: 'u-1', tgId: '101' },
      { userId: 'u-2', tgId: '102' },
    ]);
    mocks.bio.mockResolvedValueOnce({ kind: 'unknown', reason: 'http_429' });

    const summary = await runBioLinkDailyScan(log, {
      nowMs: NOW,
      paceMs: 0,
      acquireLease: alwaysAcquire,
    });
    expect(summary).toMatchObject({ scanned: 1, unknown: 1, stoppedOnRateLimit: true });
    expect(mocks.bio).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalled();
  });

  it('单用户写库失败隔离，不影响后续用户', async () => {
    mocks.candidates.mockResolvedValue([
      { userId: 'u-1', tgId: '101' },
      { userId: 'u-2', tgId: '102' },
    ]);
    mocks.bio.mockResolvedValue({ kind: 'ok', bio: 't.me/MIJINGAI_bot?startapp=inv_AB12CD34' });
    mocks.accrue
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ status: 'capped', addedCredits: 0, pendingCredits: 90 });

    const summary = await runBioLinkDailyScan(log, {
      nowMs: NOW,
      paceMs: 0,
      acquireLease: alwaysAcquire,
    });
    expect(summary).toMatchObject({ scanned: 2, failed: 1, capped: 1 });
  });
});
