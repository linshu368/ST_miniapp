import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BioLinkConfig } from '@miniapp/shared';
import type { MiniappDbUser } from '../../lib/user.js';

const mocks = vi.hoisted(() => ({ config: vi.fn(), latest: vi.fn(), code: vi.fn() }));
vi.mock('./config.js', () => ({
  readBioLinkConfig: mocks.config,
  readInviteFreeChatDays: async () => 1,
}));
vi.mock('./repository.js', () => ({
  readLatestRewardDate: mocks.latest,
  ensureOwnInviteCode: mocks.code,
}));
vi.mock('../../lib/telegram-links.js', () => ({
  resolveTelegramBotUsername: async () => 'MIJINGAI_bot',
  resolveMiniappShortName: () => 'app',
}));

const { buildBioLinkPrompt, bioLinkPromptCap } = await import('./prompt.js');

const CONFIG: BioLinkConfig = {
  enabled: true,
  daily_credits: 16,
  monthly_credits: 500,
  intro_text: '秘境AI',
  prompt: { enabled: true, min_account_age_days: 7, max_shows: 2, min_interval_hours: 24 },
  tutorial: { ios: [], android: [] },
};
const NOW = Date.parse('2026-12-10T04:00:00Z'); // 北京 12-10 12:00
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
  mocks.code.mockResolvedValue('AB12CD34');
});

describe('buildBioLinkPrompt', () => {
  it('老用户：本次打开再聊 1 轮后弹，带复制文本', async () => {
    await expect(build()).resolves.toEqual({
      kind: 'bio_link',
      at_rounds: 41,
      monthly_credits: 500,
      invite_free_chat_days: 1,
      bio_text: '秘境AI t.me/MIJINGAI_bot?startapp=inv_AB12CD34',
    });
  });

  it('注册未满 7 天不弹', async () => {
    await expect(build({ user: user('2026-12-04T00:00:00Z') })).resolves.toBeNull();
    expect(mocks.latest).not.toHaveBeenCalled();
  });

  it('邮箱账号（无 TG 身份）不弹', async () => {
    await expect(build({ telegramUserId: null })).resolves.toBeNull();
  });

  it('北京昨天或今天领过奖（挂着）不弹，前天领过的弹', async () => {
    mocks.latest.mockResolvedValue('2026-12-09');
    await expect(build()).resolves.toBeNull();
    mocks.latest.mockResolvedValue('2026-12-10');
    await expect(build()).resolves.toBeNull();
    mocks.latest.mockResolvedValue('2026-12-08');
    await expect(build()).resolves.not.toBeNull();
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
