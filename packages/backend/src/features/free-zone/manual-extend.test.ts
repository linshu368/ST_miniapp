import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FreeZoneConfigSchema } from '@miniapp/shared';

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  rpc: vi.fn(),
  validUntil: vi.fn(),
  latestGrant: vi.fn(),
  community: vi.fn(),
  manual: vi.fn(),
  config: vi.fn(),
  trial: vi.fn(),
  eqCalls: [] as Array<[string, string]>,
}));

vi.mock('../../lib/supabase.js', () => ({
  getDomainDb: () => ({
    rpc: mocks.rpc,
    from: () => ({
      select: () => ({
        eq: (column: string, value: string) => {
          mocks.eqCalls.push([column, value]);
          return { abortSignal: () => ({ maybeSingle: mocks.user }) };
        },
      }),
    }),
  }),
}));
vi.mock('../../lib/user.js', () => ({ findUserCreatedAt: vi.fn() }));
vi.mock('../../infrastructure/repositories/MiniappVipRepository.js', () => ({
  MiniappVipRepository: class {
    readValidUntil = mocks.validUntil;
    readLatestGrantAt = mocks.latestGrant;
  },
}));
vi.mock('../community/facts.js', () => ({ readCommunityFreeChat: mocks.community }));
vi.mock('./config.js', () => ({ fetchFreeZoneConfig: mocks.config }));
vi.mock('./manual-grants.js', () => ({ readManualFreeChat: mocks.manual }));
vi.mock('./trial-hours-experiment.js', () => ({ resolveTrialHoursOverride: mocks.trial }));

const { extendFreeChat, FreeChatExtendError } = await import('./manual-extend.js');

const config = FreeZoneConfigSchema.parse({
  enabled: true,
  access: { enabled: true, trial_since: '2026-11-18T16:00:00Z', trial_hours: 36 },
});
const now = () => new Date('2026-12-03T10:00:00+08:00');
const UID = '61611cb5-345a-4252-bd82-ce8542d71402';
const run = (over: Partial<Parameters<typeof extendFreeChat>[0]> = {}) =>
  extendFreeChat({ userRef: '8995231257', hours: 48, operator: 'op-1', now, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.eqCalls.length = 0;
  mocks.user.mockResolvedValue({
    data: { id: UID, created_at: '2026-11-01T00:00:00+08:00' },
    error: null,
  });
  mocks.config.mockResolvedValue(config);
  mocks.validUntil.mockResolvedValue(null);
  mocks.latestGrant.mockResolvedValue(null);
  mocks.community.mockResolvedValue({
    grantedAt: '2026-12-02T22:49:10+08:00',
    startsAt: '2026-12-02T22:49:10+08:00',
    endsAt: '2026-12-05T22:49:10+08:00',
  });
  mocks.manual.mockResolvedValue([]);
  mocks.trial.mockResolvedValue(null);
  mocks.rpc.mockResolvedValue({
    data: [{ starts_at: '2026-12-05T14:49:10+00:00', ends_at: '2026-12-07T14:49:10+00:00' }],
    error: null,
  });
});

describe('extendFreeChat', () => {
  it('extends from the end of the open community window and records the operator', async () => {
    const result = await run({ reason: '补偿' });
    expect(mocks.eqCalls[0]).toEqual(['tg_id', '8995231257']);
    expect(mocks.rpc).toHaveBeenCalledWith('grant_free_chat_manual', {
      p_user_id: UID,
      p_hours: 48,
      p_extend_from: new Date('2026-12-05T22:49:10+08:00').toISOString(),
      p_operator: 'op-1',
      p_reason: '补偿',
    });
    expect(result).toMatchObject({
      user_id: UID,
      dry_run: false,
      current_ends_at: new Date('2026-12-05T22:49:10+08:00').toISOString(),
    });
  });

  it('dry run computes the window without writing', async () => {
    const result = await run({ dryRun: true });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      dry_run: true,
      starts_at: new Date('2026-12-05T22:49:10+08:00').toISOString(),
      ends_at: new Date('2026-12-07T22:49:10+08:00').toISOString(),
    });
  });

  it('starts now when nothing is open', async () => {
    mocks.community.mockResolvedValue(null);
    const result = await run({ dryRun: true });
    expect(result).toMatchObject({
      current_ends_at: null,
      starts_at: now().toISOString(),
      ends_at: new Date(now().getTime() + 48 * 3_600_000).toISOString(),
    });
  });

  it('stacks on an earlier extension', async () => {
    mocks.manual.mockResolvedValue([
      {
        grantedAt: '2026-12-03T09:00:00+08:00',
        startsAt: '2026-12-05T22:49:10+08:00',
        endsAt: '2026-12-06T22:49:10+08:00',
      },
    ]);
    const result = await run({ dryRun: true });
    expect(result.starts_at).toBe(new Date('2026-12-06T22:49:10+08:00').toISOString());
  });

  it('looks users up by UUID and rejects other references', async () => {
    await run({ userRef: UID, dryRun: true });
    expect(mocks.eqCalls[0]).toEqual(['id', UID]);
    await expect(run({ userRef: 'abc' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('fails without writing when the user is missing or facts cannot be read', async () => {
    mocks.user.mockResolvedValue({ data: null, error: null });
    await expect(run()).rejects.toBeInstanceOf(FreeChatExtendError);
    mocks.user.mockResolvedValue({ data: { id: UID, created_at: null }, error: null });
    mocks.manual.mockRejectedValue(new Error('timeout'));
    await expect(run()).rejects.toThrow('timeout');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
