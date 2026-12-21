import { describe, expect, it } from 'vitest';

import {
  inRenewalWindow,
  parseVipRenewalConfig,
  renewalChain,
  resolveVipRenewalOffer,
  type RenewalFreeZoneAccess,
} from './renewal-offer.js';

// 时间都写北京时间；2026-12-24、12-31 是周四
const bj = (local: string) => new Date(`${local}+08:00`).getTime();
const iso = (local: string) => new Date(bj(local)).toISOString();

const access: RenewalFreeZoneAccess = {
  vip_welcome_days: 5,
  vip_weekly: { weekday: 4, start_minute: 720, duration_minutes: 1440 },
};
const config = { enabled: true, price_cents: 5288, free_chat_days: 6 };
const plan = { price_cents: 5888, bonus_credits: 3000 };

const offerAt = (now: string, validUntil: string | null, overrides = {}) =>
  resolveVipRenewalOffer({
    config,
    plan,
    access,
    validUntil: validUntil === null ? null : iso(validUntil),
    nowMs: bj(now),
    ...overrides,
  });

describe('inRenewalWindow', () => {
  it('opens exactly 7 days before expiry and closes at expiry', () => {
    const validUntil = bj('2026-12-27T10:00:00');
    expect(inRenewalWindow(validUntil, bj('2026-12-20T10:00:00'))).toBe(true);
    expect(inRenewalWindow(validUntil, bj('2026-12-20T09:59:59'))).toBe(false);
    expect(inRenewalWindow(validUntil, bj('2026-12-27T09:59:59'))).toBe(true);
    expect(inRenewalWindow(validUntil, validUntil)).toBe(false);
    expect(inRenewalWindow(Number.NaN, bj('2026-12-20T10:00:00'))).toBe(false);
  });
});

describe('renewalChain', () => {
  it('links the VIP day, the 6 renewal days and the next VIP day into 8 days', () => {
    const vipDay = { startsAt: bj('2026-12-24T12:00:00'), endsAt: bj('2026-12-25T12:00:00') };
    expect(renewalChain(vipDay, 6)).toEqual({
      startsAt: bj('2026-12-24T12:00:00'),
      endsAt: bj('2027-01-01T12:00:00'),
      days: 8,
    });
  });

  it('stops at the renewal days when they cannot reach the next VIP day', () => {
    const vipDay = { startsAt: bj('2026-12-24T12:00:00'), endsAt: bj('2026-12-25T12:00:00') };
    expect(renewalChain(vipDay, 3)).toEqual({
      startsAt: bj('2026-12-24T12:00:00'),
      endsAt: bj('2026-12-28T12:00:00'),
      days: 4,
    });
  });
});

describe('resolveVipRenewalOffer', () => {
  it('is null outside the window, after expiry, or when switched off', () => {
    expect(offerAt('2026-12-20T09:59:59', '2026-12-27T10:00:00')).toBeNull();
    expect(offerAt('2026-12-27T10:00:00', '2026-12-27T10:00:00')).toBeNull();
    expect(offerAt('2026-12-22T10:00:00', null)).toBeNull();
    expect(offerAt('2026-12-22T10:00:00', '2026-12-27T10:00:00', { config: null })).toBeNull();
    expect(
      offerAt('2026-12-22T10:00:00', '2026-12-27T10:00:00', {
        config: { ...config, enabled: false },
      })
    ).toBeNull();
    // 续费价不低于月卡价：没有优惠
    expect(
      offerAt('2026-12-22T10:00:00', '2026-12-27T10:00:00', {
        plan: { ...plan, price_cents: 5288 },
      })
    ).toBeNull();
  });

  it('shows the 600 stardust saving and the 8-day chain before the VIP day', () => {
    expect(offerAt('2026-12-22T10:00:00', '2026-12-27T10:00:00')).toEqual({
      ends_at: iso('2026-12-27T10:00:00'),
      phase: 'open',
      price_cents: 5288,
      original_price_cents: 5888,
      saved_credits: 600,
      bonus_credits: 3000,
      free_chat_days: 6,
      normal_free_chat_days: 5,
      vip_day: { starts_at: iso('2026-12-24T12:00:00'), ends_at: iso('2026-12-25T12:00:00') },
      chain: {
        starts_at: iso('2026-12-24T12:00:00'),
        ends_at: iso('2027-01-01T12:00:00'),
        days: 8,
      },
    });
  });

  it('marks the VIP day and then the last 48 hours', () => {
    expect(offerAt('2026-12-24T13:00:00', '2026-12-27T10:00:00')?.phase).toBe('vip_day');
    // 12-25 10:00 已进最后 48 小时，但畅聊日到 12:00 才结束，先按畅聊日
    expect(offerAt('2026-12-25T10:00:00', '2026-12-27T10:00:00')?.phase).toBe('vip_day');
    // 畅聊日结束：最后 48 小时，不再提连续天数
    const after = offerAt('2026-12-25T12:00:00', '2026-12-27T10:00:00');
    expect(after).toMatchObject({ phase: 'last48', vip_day: null, chain: null });
  });

  it('prefers the VIP day phase when it falls inside the last 48 hours', () => {
    expect(offerAt('2026-12-24T13:00:00', '2026-12-25T20:00:00')?.phase).toBe('vip_day');
  });

  it('ignores a VIP day that starts after expiry and drops chat talk when free chat is off', () => {
    // 窗口 12-17 09:00 → 12-24 09:00：12-17 12:00 的畅聊日在窗口里，12-24 那次在到期后
    expect(offerAt('2026-12-20T10:00:00', '2026-12-24T09:00:00')?.vip_day).toBeNull();
    const noChat = offerAt('2026-12-22T10:00:00', '2026-12-27T10:00:00', { access: null });
    expect(noChat).toMatchObject({ vip_day: null, chain: null, normal_free_chat_days: 0 });
  });
});

describe('parseVipRenewalConfig', () => {
  it('treats a missing or invalid config as off', () => {
    expect(parseVipRenewalConfig(null)).toBeNull();
    expect(parseVipRenewalConfig({ value: { enabled: true }, version: 1 } as never)).toBeNull();
    expect(parseVipRenewalConfig({ value: config, version: 2 } as never)).toEqual(config);
  });
});
