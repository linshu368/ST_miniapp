import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FreeZoneConfigSchema } from '@miniapp/shared';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  createdAt: vi.fn(),
  validUntil: vi.fn(),
  latestGrant: vi.fn(),
  config: vi.fn(),
  trialHoursOverride: vi.fn(),
  manual: vi.fn(),
}));

vi.mock('../../lib/supabase.js', () => ({
  getDomainDb: () => ({ rpc: mocks.rpc }),
}));
vi.mock('../../lib/user.js', () => ({ findUserCreatedAt: mocks.createdAt }));
vi.mock('../../infrastructure/repositories/MiniappVipRepository.js', () => ({
  MiniappVipRepository: class {
    readValidUntil = mocks.validUntil;
    readLatestGrantAt = mocks.latestGrant;
  },
}));
vi.mock('../free-zone/config.js', () => ({ fetchFreeZoneConfig: mocks.config }));
vi.mock('../free-zone/manual-grants.js', () => ({ readManualFreeChat: mocks.manual }));
vi.mock('../free-zone/trial-hours-experiment.js', () => ({
  resolveTrialHoursOverride: mocks.trialHoursOverride,
}));

const { grantCommunityFreeChat } = await import('./free-chat.js');

const config = FreeZoneConfigSchema.parse({
  enabled: true,
  access: {
    enabled: true,
    trial_since: '2026-11-18T16:00:00Z',
    trial_hours: 36,
    community_days: 3,
  },
});
const now = () => new Date('2026-12-02T10:10:00+08:00');
const grant = () =>
  grantCommunityFreeChat({ userId: 'u1', telegramUserId: '42', chatId: '-100', updateId: 7, now });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config.mockResolvedValue(config);
  mocks.validUntil.mockResolvedValue(null);
  mocks.latestGrant.mockResolvedValue(null);
  mocks.manual.mockResolvedValue([]);
  mocks.trialHoursOverride.mockResolvedValue(null);
  mocks.rpc.mockResolvedValue({
    data: [
      {
        status: 'rewarded',
        starts_at: '2026-12-03T22:00:00+08:00',
        ends_at: '2026-12-06T22:00:00+08:00',
        granted_at: '2026-12-02T10:10:00+08:00',
      },
    ],
    error: null,
  });
});

describe('grantCommunityFreeChat', () => {
  it('extends a join during the trial from the trial end', async () => {
    mocks.createdAt.mockResolvedValue('2026-12-02T10:00:00+08:00');
    const result = await grant();
    expect(mocks.rpc).toHaveBeenCalledWith('grant_community_join_free_chat', {
      p_user_id: 'u1',
      p_telegram_user_id: '42',
      p_community_chat_id: '-100',
      p_free_chat_days: 3,
      p_extend_from: new Date('2026-12-03T22:00:00+08:00').toISOString(),
      p_telegram_update_id: 7,
    });
    expect(result).toEqual({
      status: 'rewarded',
      days: 3,
      grantedAt: '2026-12-02T10:10:00+08:00',
      endsAt: '2026-12-06T22:00:00+08:00',
      extended: true,
    });
  });

  it('starts from now when nothing is open', async () => {
    mocks.createdAt.mockResolvedValue('2026-11-01T10:00:00+08:00');
    await grant();
    expect(mocks.rpc.mock.calls[0]?.[1]).toMatchObject({ p_extend_from: null });
  });

  it('fails instead of granting from now when user facts cannot be read', async () => {
    mocks.createdAt.mockRejectedValue(new Error('timeout'));
    await expect(grant()).rejects.toThrow('timeout');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('surfaces database errors', async () => {
    mocks.createdAt.mockResolvedValue(null);
    mocks.rpc.mockResolvedValue({ data: null, error: new Error('boom') });
    await expect(grant()).rejects.toThrow('boom');
  });

  it('extends from 72h trial end when trial-hours experiment overrides trial_hours', async () => {
    mocks.createdAt.mockResolvedValue('2026-12-02T10:00:00+08:00');
    mocks.trialHoursOverride.mockResolvedValue(72);
    await grant();
    expect(mocks.rpc.mock.calls[0]?.[1]).toMatchObject({
      p_extend_from: new Date('2026-12-05T10:00:00+08:00').toISOString(),
    });
  });
});
