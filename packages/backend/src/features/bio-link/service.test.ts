import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BioLinkConfig } from '@miniapp/shared';

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  inviteDays: vi.fn(),
  bot: vi.fn(),
  code: vi.fn(),
  latest: vi.fn(),
  grant: vi.fn(),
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
  readLatestRewardDate: mocks.latest,
  grantDailyReward: mocks.grant,
  readInviteRewardTotals: mocks.totals,
}));
vi.mock('./telegram-bio.js', () => ({ readTelegramBio: mocks.bio }));

const { checkBioLink, beijingDate, BioLinkUnavailableError } = await import('./service.js');

const CONFIG: BioLinkConfig = {
  enabled: true,
  daily_credits: 16,
  monthly_credits: 500,
  intro_text: '秘境AI  ——免费高质量的无限制成人AI聊天平台',
  prompt: { enabled: true, min_account_age_days: 7, max_shows: 2, min_interval_hours: 24 },
  tutorial: { ios: ['https://example.com/1.png'], android: [] },
};
// 北京 2026-12-10 12:00
const NOW = Date.parse('2026-12-10T04:00:00Z');
const LINKED_BIO = '随便写 t.me/MIJINGAI_bot?startapp=inv_AB12CD34';
let seq = 0;
const run = (over: Partial<Parameters<typeof checkBioLink>[0]> = {}) =>
  checkBioLink({
    userId: `u-${seq}`,
    telegramUserId: '1001',
    force: false,
    since: null,
    nowMs: NOW,
    ...over,
  });

beforeEach(() => {
  vi.clearAllMocks();
  seq += 1; // 每个用例换用户，避开进程内缓存
  mocks.config.mockResolvedValue(CONFIG);
  mocks.inviteDays.mockResolvedValue(1);
  mocks.bot.mockResolvedValue('MIJINGAI_bot');
  mocks.code.mockResolvedValue('AB12CD34');
  mocks.latest.mockResolvedValue(null);
  mocks.grant.mockResolvedValue(16);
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
    const { data } = await run();
    expect(data.enabled).toBe(false);
    expect(mocks.bio).not.toHaveBeenCalled();
    expect(mocks.code).not.toHaveBeenCalled();
  });

  it('今天第一次检测到挂着：按北京日期发奖', async () => {
    const { data } = await run();
    expect(data).toMatchObject({
      enabled: true,
      state: 'linked',
      granted_credits: 16,
      link: 't.me/MIJINGAI_bot?startapp=inv_AB12CD34',
      bio_text: `${CONFIG.intro_text} t.me/MIJINGAI_bot?startapp=inv_AB12CD34`,
      invite: { invited_count: 2, free_chat_days: 4 },
      new_invite_rewards: { count: 1, free_chat_days: 1 },
      invite_free_chat_days: 1,
    });
    expect(mocks.grant).toHaveBeenCalledWith(`u-${seq}`, '2026-12-10', 16);
  });

  it('今天领过：不问 Telegram、不再发', async () => {
    mocks.latest.mockResolvedValue('2026-12-10');
    const { data, meta } = await run({ force: true });
    expect(data).toMatchObject({ state: 'linked', granted_credits: 0 });
    expect(mocks.bio).not.toHaveBeenCalled();
    expect(mocks.grant).not.toHaveBeenCalled();
    expect(meta.telegramMs).toBeNull();
  });

  it('没挂：从没领过是 missing，领过是 removed', async () => {
    mocks.bio.mockResolvedValue({ kind: 'ok', bio: '只有文字 秘境AI' });
    expect((await run()).data.state).toBe('missing');
    seq += 1;
    mocks.latest.mockResolvedValue('2026-12-08');
    expect((await run()).data.state).toBe('removed');
    expect(mocks.grant).not.toHaveBeenCalled();
  });

  it('读不到简介：unreadable，不发奖', async () => {
    mocks.bio.mockResolvedValue({ kind: 'unreadable' });
    const { data } = await run();
    expect(data).toMatchObject({
      state: 'unreadable',
      granted_credits: 0,
      bot_username: 'MIJINGAI_bot',
    });
  });

  it('Telegram 故障：unknown，不缓存，下次重试', async () => {
    mocks.bio.mockResolvedValue({ kind: 'unknown', reason: 'http_502' });
    expect((await run()).data.state).toBe('unknown');
    mocks.bio.mockResolvedValue({ kind: 'ok', bio: LINKED_BIO });
    expect((await run()).data.state).toBe('linked');
    expect(mocks.bio).toHaveBeenCalledTimes(2);
  });

  it('普通检测 10 分钟内用缓存；强制检测 3 秒后重新问', async () => {
    mocks.bio.mockResolvedValue({ kind: 'ok', bio: '没挂' });
    await run();
    const second = await run({ nowMs: NOW + 60_000 });
    expect(second.meta.cached).toBe(true);
    expect(mocks.bio).toHaveBeenCalledTimes(1);
    const forced = await run({ force: true, nowMs: NOW + 60_000 });
    expect(forced.meta.cached).toBe(false);
    expect(mocks.bio).toHaveBeenCalledTimes(2);
    const quickForced = await run({ force: true, nowMs: NOW + 61_000 });
    expect(quickForced.meta.cached).toBe(true);
  });

  it('发奖失败向上抛（接口回 500，不吞成成功）', async () => {
    mocks.grant.mockRejectedValue(new Error('db down'));
    await expect(run()).rejects.toThrow('db down');
  });

  it('拿不到 bot username：BioLinkUnavailableError', async () => {
    mocks.bot.mockResolvedValue(null);
    await expect(run()).rejects.toBeInstanceOf(BioLinkUnavailableError);
  });
});
