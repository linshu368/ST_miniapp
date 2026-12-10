import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), covered: vi.fn() }));
vi.mock('./supabase.js', () => ({ getDomainDb: () => ({ rpc: mocks.rpc }) }));
vi.mock('../features/free-zone/covered-until.js', () => ({
  readFreeChatCoveredUntil: mocks.covered,
}));

const { checkInviteChatRoundsReward, checkInviteFirstPaidReward } =
  await import('./invite-rewards.js');

const log = {
  biz: { info: vi.fn() },
  sys: { warn: vi.fn(), error: vi.fn() },
};
const INVITER = 'a0000000-0000-4000-8000-000000000001';
const INVITEE = 'b0000000-0000-4000-8000-000000000002';
const COVERED = Date.parse('2026-12-11T00:00:00Z');

function rpcReturns(
  check: unknown,
  grant: unknown = {
    status: 'granted',
    inviter_user_id: INVITER,
    free_chat_hours: 24,
    ends_at: '2026-12-12T00:00:00Z',
  }
) {
  mocks.rpc.mockImplementation(async (name: string) =>
    name === 'grant_invite_reward' ? { data: [grant], error: null } : { data: [check], error: null }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.covered.mockResolvedValue(COVERED);
});

describe('invite free chat rewards', () => {
  it('3 轮达标：按邀请人畅聊终点顺延发放', async () => {
    rpcReturns({ status: 'eligible', inviter_user_id: INVITER, free_chat_days: 1 });
    await checkInviteChatRoundsReward(INVITEE, log);
    expect(mocks.covered).toHaveBeenCalledWith({ id: INVITER }, expect.any(Date));
    expect(mocks.rpc).toHaveBeenLastCalledWith('grant_invite_reward', {
      p_rule_key: 'invitee_chat_rounds',
      p_invitee_user_id: INVITEE,
      p_order_id: null,
      p_extend_from: new Date(COVERED).toISOString(),
    });
    expect(log.biz.info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'invite.free_chat.granted',
        freeChatHours: 24,
        extendFromDegraded: false,
      }),
      expect.any(String)
    );
  });

  it('首付：带订单号判定与发放', async () => {
    rpcReturns({ status: 'eligible', inviter_user_id: INVITER, free_chat_days: 3 });
    await checkInviteFirstPaidReward({ userId: INVITEE, orderId: 'ord-1' }, log);
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'check_invite_first_paid_reward', {
      p_invitee_user_id: INVITEE,
      p_order_id: 'ord-1',
    });
    expect(mocks.rpc).toHaveBeenLastCalledWith(
      'grant_invite_reward',
      expect.objectContaining({ p_rule_key: 'invitee_first_paid', p_order_id: 'ord-1' })
    );
  });

  it('不达标：只判定，不读顺延、不发', async () => {
    rpcReturns({ status: 'below_threshold', inviter_user_id: INVITER, free_chat_days: 1 });
    await checkInviteChatRoundsReward(INVITEE, log);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.covered).not.toHaveBeenCalled();
  });

  it('读顺延失败：以 null 起点照发，并标记降级', async () => {
    rpcReturns({ status: 'eligible', inviter_user_id: INVITER, free_chat_days: 1 });
    mocks.covered.mockRejectedValue(new Error('config down'));
    await checkInviteChatRoundsReward(INVITEE, log);
    expect(mocks.rpc).toHaveBeenLastCalledWith(
      'grant_invite_reward',
      expect.objectContaining({ p_extend_from: null })
    );
    expect(log.sys.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'invite.free_chat.extend_from_degraded' }),
      expect.any(String)
    );
    expect(log.biz.info).toHaveBeenCalledWith(
      expect.objectContaining({ extendFromDegraded: true }),
      expect.any(String)
    );
  });

  it('判定或发放 RPC 失败、抛异常：只记 error，不向外抛', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    await expect(checkInviteChatRoundsReward(INVITEE, log)).resolves.toBeUndefined();
    rpcReturns({ status: 'eligible', inviter_user_id: INVITER, free_chat_days: 1 });
    mocks.rpc.mockImplementation(async (name: string) =>
      name === 'grant_invite_reward'
        ? { data: null, error: { message: 'grant failed' } }
        : {
            data: [{ status: 'eligible', inviter_user_id: INVITER, free_chat_days: 1 }],
            error: null,
          }
    );
    await expect(checkInviteChatRoundsReward(INVITEE, log)).resolves.toBeUndefined();
    mocks.rpc.mockRejectedValue(new Error('network'));
    await expect(
      checkInviteFirstPaidReward({ userId: INVITEE, orderId: 'o' }, log)
    ).resolves.toBeUndefined();
    expect(log.sys.error).toHaveBeenCalledTimes(3);
    expect(log.biz.info).not.toHaveBeenCalled();
  });

  it('库里复判成 duplicated：不记发放日志', async () => {
    rpcReturns(
      { status: 'eligible', inviter_user_id: INVITER, free_chat_days: 1 },
      { status: 'duplicated', inviter_user_id: INVITER, free_chat_hours: 0, ends_at: null }
    );
    await checkInviteChatRoundsReward(INVITEE, log);
    expect(log.biz.info).not.toHaveBeenCalled();
  });
});
