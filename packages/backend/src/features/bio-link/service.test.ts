import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BioLinkConfig } from '@miniapp/shared';

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  inviteDays: vi.fn(),
  bot: vi.fn(),
  code: vi.fn(),
  vault: vi.fn(),
  accrue: vi.fn(),
  claim: vi.fn(),
  readState: vi.fn(),
  upsertState: vi.fn(),
  totals: vi.fn(),
  bio: vi.fn(),
}));
vi.mock('./config.js', () => ({
  readBioLinkConfig: mocks.config,
  readInviteFreeChatDays: mocks.inviteDays,
}));
vi.mock('../../lib/telegram-links.js', () => ({
  resolveTelegramBotUsername: mocks.bot,
  resolveMiniappShortName: () => 'app',
}));
vi.mock('./repository.js', () => ({
  ensureOwnInviteCode: mocks.code,
  readVaultSummary: mocks.vault,
  accrueDailyReward: mocks.accrue,
  claimPendingRewards: mocks.claim,
  readBioLinkState: mocks.readState,
  upsertBioLinkState: mocks.upsertState,
  readInviteRewardTotals: mocks.totals,
}));
vi.mock('./telegram-bio.js', () => ({ readTelegramBio: mocks.bio }));

const { checkBioLink, claimBioLink, beijingDate, BioLinkUnavailableError } =
  await import('./service.js');

const CONFIG: BioLinkConfig = {
  enabled: true,
  daily_credits: 30,
  cap_days: 3,
  monthly_credits: 900,
  intro_text: '秘境AI  ——免费高质量的无限制成人AI聊天平台',
  prompt: { enabled: true, min_account_age_days: 7, max_shows: 2, min_interval_hours: 24 },
  tutorial: { ios: ['https://example.com/1.png'], android: [] },
};
// 北京 2026-12-11 12:00
const NOW = Date.parse('2026-12-11T04:00:00Z');
const LINKED_BIO = '随便写 t.me/MIJINGAI_bot?startapp=inv_AB12CD34';
let seq = 0;
const runCheck = (over: Partial<Parameters<typeof checkBioLink>[0]> = {}) =>
  checkBioLink({
    userId: `u-${seq}`,
    telegramUserId: '1001',
    force: false,
    since: null,
    nowMs: NOW,
    ...over,
  });
const runClaim = (over: Partial<Parameters<typeof claimBioLink>[0]> = {}) =>
  claimBioLink({
    userId: `u-${seq}`,
    telegramUserId: '1001',
    nowMs: NOW,
    ...over,
  });

beforeEach(() => {
  vi.clearAllMocks();
  seq += 1;
  mocks.config.mockResolvedValue(CONFIG);
  mocks.inviteDays.mockResolvedValue(1);
  mocks.bot.mockResolvedValue('MIJINGAI_bot');
  mocks.code.mockResolvedValue('AB12CD34');
  mocks.vault.mockResolvedValue({
    pendingCredits: 0,
    latestRewardDate: null,
    accruedToday: false,
    claimedToday: false,
    everRewarded: false,
  });
  mocks.readState.mockResolvedValue(null);
  mocks.upsertState.mockResolvedValue(undefined);
  mocks.accrue.mockResolvedValue({ status: 'accrued', addedCredits: 30, pendingCredits: 30 });
  mocks.claim.mockResolvedValue({
    status: 'claimed',
    claimedCredits: 30,
    claimedDays: 1,
    ledgerId: 'ledger-1',
  });
  mocks.totals.mockResolvedValue({
    invitedCount: 2,
    freeChatHours: 96,
    newCount: 1,
    newFreeChatHours: 24,
  });
  mocks.bio.mockResolvedValue({ kind: 'ok', bio: LINKED_BIO });
});

describe('checkBioLink', () => {
  it('北京日期', () => {
    expect(beijingDate(Date.parse('2026-12-10T15:59:59Z'))).toBe('2026-12-10');
    expect(beijingDate(Date.parse('2026-12-10T16:00:00Z'))).toBe('2026-12-11');
  });

  it('配置关闭：enabled false，不读任何东西', async () => {
    mocks.config.mockResolvedValue(null);
    const { data } = await runCheck();
    expect(data.enabled).toBe(false);
    expect(mocks.bio).not.toHaveBeenCalled();
    expect(mocks.accrue).not.toHaveBeenCalled();
  });

  it('首次检测到挂着：写状态并进池 +30（不直接入钱包，claimed_credits=0）', async () => {
    const { data, meta } = await runCheck();
    expect(data).toMatchObject({
      enabled: true,
      state: 'linked',
      daily_credits: 30,
      cap_days: 3,
      cap_credits: 90,
      monthly_credits: 900,
      pending_credits: 30,
      claimed_today: false,
      claimed_credits: 0,
      granted_credits: 0,
      link: 't.me/MIJINGAI_bot?startapp=inv_AB12CD34',
      invite: { invited_count: 2, free_chat_days: 4 },
      new_invite_rewards: { count: 1, free_chat_days: 1 },
    });
    expect(meta.accruedCredits).toBe(30);
    expect(mocks.accrue).toHaveBeenCalledWith(`u-${seq}`, '2026-12-11', 30, 90);
    expect(mocks.upsertState).toHaveBeenCalledWith(
      `u-${seq}`,
      'linked',
      '2026-12-11',
      new Date(NOW).toISOString()
    );
  });

  it('旧配置缺 cap_days 时默认按 3 天计算上限', async () => {
    mocks.config.mockResolvedValue({ ...CONFIG, cap_days: undefined });
    const { data } = await runCheck();
    expect(data.cap_days).toBe(3);
    expect(data.cap_credits).toBe(90);
  });

  it('今日巡检已确认挂着且已进池：非 force 不问 Telegram', async () => {
    mocks.readState.mockResolvedValue({ status: 'linked', lastCheckedDate: '2026-12-11' });
    mocks.vault.mockResolvedValue({
      pendingCredits: 60,
      latestRewardDate: '2026-12-11',
      accruedToday: true,
      claimedToday: false,
      everRewarded: true,
    });
    const { data, meta } = await runCheck({ force: false });
    expect(data).toMatchObject({ state: 'linked', pending_credits: 60, claimed_credits: 0 });
    expect(mocks.bio).not.toHaveBeenCalled();
    expect(mocks.accrue).not.toHaveBeenCalled();
    expect(meta.telegramMs).toBeNull();
  });

  it('池子已满 90 时不重复进池，但新的一天仍校验是否仍挂着', async () => {
    mocks.readState.mockResolvedValue({ status: 'linked', lastCheckedDate: '2026-12-10' });
    mocks.vault.mockResolvedValue({
      pendingCredits: 90,
      latestRewardDate: '2026-12-10',
      accruedToday: false,
      claimedToday: false,
      everRewarded: true,
    });
    const { data } = await runCheck();
    expect(data).toMatchObject({ state: 'linked', pending_credits: 90 });
    expect(mocks.bio).toHaveBeenCalledTimes(1);
    expect(mocks.accrue).not.toHaveBeenCalled();
  });

  it('今天已领空：不再进池，池子保持 0', async () => {
    mocks.readState.mockResolvedValue({ status: 'linked', lastCheckedDate: '2026-12-11' });
    mocks.vault.mockResolvedValue({
      pendingCredits: 0,
      latestRewardDate: '2026-12-10',
      accruedToday: false,
      claimedToday: true,
      everRewarded: true,
    });
    const { data } = await runCheck();
    expect(data).toMatchObject({ state: 'linked', pending_credits: 0, claimed_today: true });
    expect(mocks.accrue).not.toHaveBeenCalled();
  });

  it('没挂：从未挂过是 missing（不落库状态）；挂过是 removed（保留待领并落库状态）', async () => {
    mocks.bio.mockResolvedValue({ kind: 'ok', bio: '只有文字 秘境AI' });
    expect((await runCheck()).data.state).toBe('missing');
    expect(mocks.upsertState).not.toHaveBeenCalled();

    seq += 1;
    mocks.vault.mockResolvedValue({
      pendingCredits: 60,
      latestRewardDate: '2026-12-10',
      accruedToday: false,
      claimedToday: false,
      everRewarded: true,
    });
    const res = await runCheck();
    expect(res.data).toMatchObject({ state: 'removed', pending_credits: 60 });
    expect(mocks.upsertState).toHaveBeenCalledWith(
      `u-${seq}`,
      'removed',
      '2026-12-11',
      new Date(NOW).toISOString()
    );
    expect(mocks.accrue).not.toHaveBeenCalled();
  });

  it('Telegram 故障：unknown，不缓存也不落库，下次重试', async () => {
    mocks.bio.mockResolvedValue({ kind: 'unknown', reason: 'http_502' });
    expect((await runCheck()).data.state).toBe('unknown');
    expect(mocks.upsertState).not.toHaveBeenCalled();
    mocks.bio.mockResolvedValue({ kind: 'ok', bio: LINKED_BIO });
    expect((await runCheck()).data.state).toBe('linked');
    expect(mocks.bio).toHaveBeenCalledTimes(2);
  });

  it('普通检测 10 分钟内用缓存；强制检测 3 秒后重新问', async () => {
    mocks.bio.mockResolvedValue({ kind: 'ok', bio: '没挂' });
    await runCheck();
    const second = await runCheck({ nowMs: NOW + 60_000 });
    expect(second.meta.cached).toBe(true);
    expect(mocks.bio).toHaveBeenCalledTimes(1);
    const forced = await runCheck({ force: true, nowMs: NOW + 60_000 });
    expect(forced.meta.cached).toBe(false);
    expect(mocks.bio).toHaveBeenCalledTimes(2);
    const quickForced = await runCheck({ force: true, nowMs: NOW + 61_000 });
    expect(quickForced.meta.cached).toBe(true);
  });

  it('拿不到 bot username：BioLinkUnavailableError', async () => {
    mocks.bot.mockResolvedValue(null);
    await expect(runCheck()).rejects.toBeInstanceOf(BioLinkUnavailableError);
  });
});

describe('claimBioLink', () => {
  it('仍挂着且池中有 60：领取清空入钱包，返回 claimed_credits=60 与 pending=0', async () => {
    mocks.vault.mockResolvedValue({
      pendingCredits: 60,
      latestRewardDate: '2026-12-11',
      accruedToday: true,
      claimedToday: false,
      everRewarded: true,
    });
    mocks.claim.mockResolvedValue({
      status: 'claimed',
      claimedCredits: 60,
      claimedDays: 2,
      ledgerId: 'ledger-2',
    });
    const { data } = await runClaim();
    expect(data).toMatchObject({
      state: 'linked',
      claimed_credits: 60,
      granted_credits: 60,
      pending_credits: 0,
      claimed_today: true,
    });
    expect(mocks.claim).toHaveBeenCalledWith(`u-${seq}`);
  });

  it('跨零点直接点领取：先补跑当日进池再合并领空', async () => {
    mocks.vault.mockResolvedValue({
      pendingCredits: 30,
      latestRewardDate: '2026-12-10',
      accruedToday: false,
      claimedToday: false,
      everRewarded: true,
    });
    mocks.accrue.mockResolvedValue({ status: 'accrued', addedCredits: 30, pendingCredits: 60 });
    mocks.claim.mockResolvedValue({
      status: 'claimed',
      claimedCredits: 60,
      claimedDays: 2,
      ledgerId: 'ledger-3',
    });
    const { data, meta } = await runClaim();
    expect(mocks.accrue).toHaveBeenCalledWith(`u-${seq}`, '2026-12-11', 30, 90);
    expect(mocks.claim).toHaveBeenCalledWith(`u-${seq}`);
    expect(meta.accruedCredits).toBe(30);
    expect(data).toMatchObject({ claimed_credits: 60, pending_credits: 0, claimed_today: true });
  });

  it('领取前把简介删了：拒绝领取，保留待领余额，返回 removed', async () => {
    mocks.readState.mockResolvedValue({ status: 'linked', lastCheckedDate: '2026-12-11' });
    mocks.vault.mockResolvedValue({
      pendingCredits: 60,
      latestRewardDate: '2026-12-11',
      accruedToday: true,
      claimedToday: false,
      everRewarded: true,
    });
    mocks.bio.mockResolvedValue({ kind: 'ok', bio: '删掉了' });
    const { data } = await runClaim();
    expect(data).toMatchObject({
      state: 'removed',
      pending_credits: 60,
      claimed_credits: 0,
      claimed_today: false,
    });
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.upsertState).toHaveBeenCalledWith(
      `u-${seq}`,
      'removed',
      '2026-12-11',
      new Date(NOW).toISOString()
    );
  });

  it('领取 RPC 失败向上抛（接口回 500，不吞成成功）', async () => {
    mocks.vault.mockResolvedValue({
      pendingCredits: 30,
      latestRewardDate: '2026-12-11',
      accruedToday: true,
      claimedToday: false,
      everRewarded: true,
    });
    mocks.claim.mockRejectedValue(new Error('db down'));
    await expect(runClaim()).rejects.toThrow('db down');
  });
});
