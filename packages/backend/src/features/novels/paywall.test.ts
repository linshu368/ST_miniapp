import { DEFAULT_NOVEL_PAYWALL_CONFIG, type NovelPaywallConfig } from '@miniapp/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const vipStatus = vi.fn();
const isUnlocked = vi.fn();
const charge = vi.fn();

// 目录模块 import 时会建 Prisma 客户端；这里只用它的 likeCount
vi.mock('../../lib/db.js', () => ({ prisma: {} }));
vi.mock('../vip/vip-status.js', () => ({
  VipStatusService: class {
    getStatusStrict = vipStatus;
  },
}));
vi.mock('../../infrastructure/repositories/NovelUnlockRepository.js', () => ({
  NovelUnlockRepository: class {
    isUnlocked = isUnlocked;
    charge = charge;
  },
}));

const {
  NovelCreditsInsufficientError,
  NovelPriceChangedError,
  chargeUnlock,
  paywallConfigFor,
  resolvePaywall,
} = await import('./paywall.js');
type Snapshot = Parameters<typeof paywallConfigFor>[0];

const USER = '11111111-1111-4111-8111-111111111111';
const BOOK = '22222222-2222-4222-8222-222222222222';
const config: NovelPaywallConfig = DEFAULT_NOVEL_PAYWALL_CONFIG;

function snapshot(stars: number, platformLikes: number, paywall = config): Snapshot {
  return {
    novels: [
      { id: BOOK, title: 't', summary: 's', tags: [], stars, chapterCount: 3, charCount: 20_000 },
    ],
    platformLikes: Int32Array.from([platformLikes]),
    paywall,
  } as unknown as Snapshot;
}

const member = (active: boolean, validUntil: string | null = null) =>
  vipStatus.mockResolvedValue({ active, valid_until: validUntil });

beforeEach(() => {
  vipStatus.mockReset();
  isUnlocked.mockReset().mockResolvedValue(false);
  charge.mockReset();
});

describe('paywallConfigFor', () => {
  it('charges only books whose like count (source stars + site likes) reaches the threshold', () => {
    expect(paywallConfigFor(snapshot(998, 0), 0)).toBeNull();
    expect(paywallConfigFor(snapshot(990, 9), 0)).toBe(config);
    expect(paywallConfigFor(snapshot(5000, 0, { ...config, enabled: false }), 0)).toBeNull();
  });
});

describe('resolvePaywall', () => {
  it('gives a guest (no account) the trial without touching membership or unlock state', async () => {
    expect(await resolvePaywall(null, BOOK, config)).toMatchObject({
      access: 'trial',
      vip_expired: false,
    });
    expect(vipStatus).not.toHaveBeenCalled();
    expect(isUnlocked).not.toHaveBeenCalled();
  });
  it('member > unlocked > trial, and flags an expired membership for the renew copy', async () => {
    member(true);
    expect((await resolvePaywall(USER, BOOK, config)).access).toBe('vip');
    member(false, '2026-11-01T00:00:00Z');
    isUnlocked.mockResolvedValue(true);
    expect(await resolvePaywall(USER, BOOK, config)).toMatchObject({
      access: 'unlocked',
      vip_expired: true,
    });
    member(false);
    isUnlocked.mockResolvedValue(false);
    expect(await resolvePaywall(USER, BOOK, config)).toMatchObject({
      access: 'trial',
      trial_chars: 1500,
      unlock_credits: 180,
      vip_expired: false,
    });
  });

  it('fails closed when membership cannot be read (never locks a paying member as trial)', async () => {
    vipStatus.mockRejectedValue(new Error('db down'));
    await expect(resolvePaywall(USER, BOOK, config)).rejects.toThrow('db down');
  });
});

describe('chargeUnlock', () => {
  it('refuses a price the user did not see, before touching the wallet', async () => {
    await expect(chargeUnlock(USER, BOOK, config, 300)).rejects.toBeInstanceOf(
      NovelPriceChangedError
    );
    expect(charge).not.toHaveBeenCalled();
  });

  it('does not charge members or books already bought', async () => {
    member(true);
    expect((await chargeUnlock(USER, BOOK, config, 180)).outcome).toBe('vip');
    member(false);
    isUnlocked.mockResolvedValue(true);
    expect((await chargeUnlock(USER, BOOK, config, 180)).outcome).toBe('already_unlocked');
    expect(charge).not.toHaveBeenCalled();
  });

  it('charges the configured price with a fresh charge id and reports the bonus-first split', async () => {
    member(false);
    charge.mockResolvedValue({ status: 'charged', mainCredits: 80, bonusCredits: 100 });
    const result = await chargeUnlock(USER, BOOK, config, 180);
    expect(result).toEqual({
      outcome: 'charged',
      chargedCredits: 180,
      mainCredits: 80,
      bonusCredits: 100,
    });
    expect(charge).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER, novelId: BOOK, amount: 180 })
    );
  });

  it('maps a concurrent duplicate to already_unlocked and a short wallet to an error', async () => {
    member(false);
    charge.mockResolvedValue({ status: 'already_charged', mainCredits: 0, bonusCredits: 0 });
    expect((await chargeUnlock(USER, BOOK, config, 180)).outcome).toBe('already_unlocked');
    charge.mockResolvedValue({ status: 'insufficient', mainCredits: 0, bonusCredits: 0 });
    await expect(chargeUnlock(USER, BOOK, config, 180)).rejects.toBeInstanceOf(
      NovelCreditsInsufficientError
    );
  });
});
