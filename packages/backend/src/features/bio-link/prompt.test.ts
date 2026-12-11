import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BioLinkConfig } from '@miniapp/shared';
import type { MiniappDbUser } from '../../lib/user.js';

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  latest: vi.fn(),
  state: vi.fn(),
  code: vi.fn(),
}));
vi.mock('./config.js', () => ({
  readBioLinkConfig: mocks.config,
  readInviteFreeChatDays: async () => 1,
}));
vi.mock('./repository.js', () => ({
  readLatestRewardDate: mocks.latest,
  readBioLinkState: mocks.state,
  ensureOwnInviteCode: mocks.code,
}));
vi.mock('../../lib/telegram-links.js', () => ({
  resolveTelegramBotUsername: async () => 'MIJINGAI_bot',
  resolveMiniappShortName: () => 'app',
}));

const { buildBioLinkPrompt, bioLinkPromptCap } = await import('./prompt.js');

const CONFIG: BioLinkConfig = {
  enabled: true,
  daily_credits: 30,
  cap_days: 3,
  monthly_credits: 900,
  intro_text: '秘境AI',
  prompt: { enabled: true, min_account_age_days: 7, max_shows: 2, min_interval_hours: 24 },
  tutorial: { ios: [], android: [] },
};
const NOW = Date.parse('2026-12-11T04:00:00Z'); // 北京 12-11 12:00
const user = (createdAt: string): MiniappDbUser => ({
  id: 'u-1',
  tg_id: '1001',
  source_id: null,
  bot_entered_at: null,
  miniapp_entered_at: null,
  total_round: 40,
  created_at: createdAt,
  updated_at: createdAt,
});
const OLD = '2026-11-20T00:00:00Z';
const build = (over: Partial<Parameters<typeof buildBioLinkPrompt>[0]> = {}) =>
  buildBioLinkPrompt({
    user: user(OLD),
    telegramUserId: '1001',
    state: undefined,
    nowMs: NOW,
    ...over,
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config.mockResolvedValue(CONFIG);
  mocks.latest.mockResolvedValue(null);
  mocks.state.mockResolvedValue(null);
  mocks.code.mockResolvedValue('AB12CD34');
});

describe('buildBioLinkPrompt', () => {
  it('老用户：本次打开再聊 1 轮后弹，带每日与每月星尘及复制文本', async () => {
    await expect(build()).resolves.toEqual({
      kind: 'bio_link',
      at_rounds: 41,
      monthly_credits: 900,
      daily_credits: 30,
      invite_free_chat_days: 1,
      bio_text: '秘境AI t.me/MIJINGAI_bot?startapp=inv_AB12CD34',
    });
  });

  it('注册未满 7 天不弹', async () => {
    await expect(build({ user: user('2026-12-06T00:00:00Z') })).resolves.toBeNull();
    expect(mocks.latest).not.toHaveBeenCalled();
  });

  it('邮箱账号（无 TG 身份）不弹', async () => {
    await expect(build({ telegramUserId: null })).resolves.toBeNull();
  });

  it('状态表为 linked（即使已满仓超过两天）一律不弹', async () => {
    mocks.state.mockResolvedValue({ status: 'linked', lastCheckedDate: '2026-12-07' });
    mocks.latest.mockResolvedValue('2026-12-07');
    await expect(build()).resolves.toBeNull();
  });

  it('已断链（removed）且前天以前产过的可以再弹', async () => {
    mocks.state.mockResolvedValue({ status: 'removed', lastCheckedDate: '2026-12-10' });
    mocks.latest.mockResolvedValue('2026-12-08');
    await expect(build()).resolves.not.toBeNull();
  });

  it('北京昨天或今天产过的（即使无状态行）也不弹', async () => {
    mocks.latest.mockResolvedValue('2026-12-10');
    await expect(build()).resolves.toBeNull();
    mocks.latest.mockResolvedValue('2026-12-11');
    await expect(build()).resolves.toBeNull();
  });

  it('次数到顶或间隔不够不弹', async () => {
    const recent = new Date(NOW - 3_600_000).toISOString();
    const old = new Date(NOW - 25 * 3_600_000).toISOString();
    await expect(build({ state: { shown_count: 2, last_shown_at: old } })).resolves.toBeNull();
    await expect(build({ state: { shown_count: 1, last_shown_at: recent } })).resolves.toBeNull();
    await expect(build({ state: { shown_count: 1, last_shown_at: old } })).resolves.not.toBeNull();
  });

  it('功能或弹窗关闭：不弹，展示上限为 0', async () => {
    mocks.config.mockResolvedValue(null);
    await expect(build()).resolves.toBeNull();
    expect(bioLinkPromptCap(null)).toEqual({ maxShows: 0, minIntervalSeconds: 0 });
    expect(
      bioLinkPromptCap({ ...CONFIG, prompt: { ...CONFIG.prompt, enabled: false } }).maxShows
    ).toBe(0);
    expect(bioLinkPromptCap(CONFIG)).toEqual({ maxShows: 2, minIntervalSeconds: 86_400 });
  });
});
