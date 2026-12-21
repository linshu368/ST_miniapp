import { describe, expect, it } from 'vitest';
import { FreeZoneConfigSchema } from '@miniapp/shared';
import {
  coveredUntil,
  evaluateFreeZoneAccess,
  freeZoneCoveredUntil,
  needsAccessFacts,
  weeklyWindows,
  type FreeZoneAccessFacts,
} from './access.js';

// 2026-11-26、12-03 是周四。时间都写北京时间（+08:00）。
const bj = (local: string) => new Date(`${local}+08:00`);
const iso = (local: string) => bj(local).toISOString();

const config = FreeZoneConfigSchema.parse({
  enabled: true,
  period: { starts_at: '2026-11-11T00:00:00+08:00', ends_at: '2026-11-22T00:00:00+08:00' },
  access: {
    enabled: true,
    trial_since: '2026-11-22T00:00:00+08:00',
    trial_hours: 72,
    vip_welcome_days: 5,
    vip_weekly: { weekday: 4, start_minute: 720, duration_minutes: 900 },
  },
});

const oldUser: FreeZoneAccessFacts = {
  createdAt: '2026-11-15T10:00:00+08:00',
  vipValidUntil: null,
  lastVipGrantAt: null,
};
const vipUser: FreeZoneAccessFacts = {
  ...oldUser,
  vipValidUntil: '2026-12-31T00:00:00+08:00',
  lastVipGrantAt: '2026-11-01T10:00:00+08:00',
};

const run = (now: string, facts: FreeZoneAccessFacts | null, cfg = config) =>
  evaluateFreeZoneAccess({ config: cfg, now: bj(now), facts });

describe('weeklyWindows', () => {
  const weekly = config.access.vip_weekly;
  const at = (local: string) => weeklyWindows(weekly, bj(local).getTime());

  it('opens Thursday 12:00 and closes Friday 03:00 Beijing time', () => {
    expect(at('2026-11-26T11:59:59').current).toBeNull();
    expect(at('2026-11-26T11:59:59').next.startsAt).toBe(bj('2026-11-26T12:00:00').getTime());
    expect(at('2026-11-26T12:00:00').current?.endsAt).toBe(bj('2026-11-27T03:00:00').getTime());
    expect(at('2026-11-27T02:59:59').current).not.toBeNull();
    expect(at('2026-11-27T03:00:00').current).toBeNull();
    expect(at('2026-11-27T03:00:00').next.startsAt).toBe(bj('2026-12-03T12:00:00').getTime());
  });

  it('handles the Beijing date differing from the UTC date and year ends', () => {
    // 北京周四 07:00 = UTC 周三 23:00
    expect(at('2026-11-26T07:00:00').next.startsAt).toBe(bj('2026-11-26T12:00:00').getTime());
    // 2026-12-31 是周四
    expect(at('2026-12-31T23:00:00').current?.endsAt).toBe(bj('2027-01-01T03:00:00').getTime());
  });
});

describe('evaluateFreeZoneAccess', () => {
  it('keeps the welfare-only behaviour when access is off', () => {
    const off = FreeZoneConfigSchema.parse({ ...config, access: { enabled: false } });
    expect(run('2026-11-20T12:00:00', null, off).state).toEqual({
      kind: 'open',
      via: 'welfare',
      endsAt: bj('2026-11-22T00:00:00').getTime(),
    });
    expect(run('2026-11-26T13:00:00', vipUser, off).state.kind).toBe('hidden');
    expect(run('2026-11-10T13:00:00', null, off).state.kind).toBe('not_started');
    expect(needsAccessFacts(off, bj('2026-11-26T13:00:00'))).toBe(false);
  });

  it('opens for everyone during the welfare period without reading facts', () => {
    expect(needsAccessFacts(config, bj('2026-11-20T12:00:00'))).toBe(false);
    expect(run('2026-11-20T12:00:00', null).audience).toBe('everyone');
    expect(needsAccessFacts(config, bj('2026-11-22T00:00:00'))).toBe(true);
  });

  it('gives non-members the VIP-only state with the current or next VIP day', () => {
    const outside = run('2026-11-25T20:00:00', oldUser);
    expect(outside.audience).toBe('non_vip');
    expect(outside.state).toEqual({
      kind: 'vip_only',
      vipDay: {
        open: false,
        startsAt: bj('2026-11-26T12:00:00').getTime(),
        endsAt: bj('2026-11-27T03:00:00').getTime(),
      },
    });
    const during = run('2026-11-26T20:00:00', oldUser).state;
    expect(during).toMatchObject({ kind: 'vip_only', vipDay: { open: true } });
  });

  it('opens on the VIP day for members and waits otherwise', () => {
    expect(run('2026-11-26T13:00:00', vipUser).state).toEqual({
      kind: 'open',
      via: 'vip_weekly',
      endsAt: bj('2026-11-27T03:00:00').getTime(),
    });
    expect(run('2026-11-27T03:00:00', vipUser).state).toEqual({
      kind: 'vip_waiting',
      startsAt: bj('2026-12-03T12:00:00').getTime(),
    });
  });

  it('cuts member windows at expiry and treats expired members as non-members', () => {
    const expiring = { ...vipUser, vipValidUntil: '2026-11-26T15:00:00+08:00' };
    expect(run('2026-11-26T13:00:00', expiring).state).toMatchObject({
      kind: 'open',
      endsAt: bj('2026-11-26T15:00:00').getTime(),
    });
    expect(run('2026-11-26T15:00:00', expiring).audience).toBe('non_vip');
    // 下一个周四前就到期：不显示「等下次」，按会员专享（续费）处理
    const beforeNext = { ...vipUser, vipValidUntil: '2026-11-30T00:00:00+08:00' };
    expect(run('2026-11-27T10:00:00', beforeNext).state.kind).toBe('vip_only');
  });

  it('opens the welcome window after a purchase and picks the later end on overlap', () => {
    const fresh = { ...vipUser, lastVipGrantAt: '2026-11-23T10:00:00+08:00' };
    expect(run('2026-11-24T09:00:00', fresh).state).toEqual({
      kind: 'open',
      via: 'vip_welcome',
      endsAt: bj('2026-11-28T10:00:00').getTime(),
    });
    expect(run('2026-11-26T13:00:00', fresh).state).toMatchObject({
      via: 'vip_welcome',
      endsAt: bj('2026-11-28T10:00:00').getTime(),
    });
    const late = { ...vipUser, lastVipGrantAt: '2026-11-22T00:00:00+08:00' };
    expect(run('2026-11-26T13:00:00', late).state).toMatchObject({
      via: 'vip_weekly',
      endsAt: bj('2026-11-27T03:00:00').getTime(),
    });
  });

  it('gives new users a 72-hour trial from registration', () => {
    const newbie = { ...oldUser, createdAt: '2026-11-23T09:00:00+08:00' };
    const trial = run('2026-11-25T09:00:00', newbie);
    expect(trial).toMatchObject({ audience: 'trial', inTrial: true });
    expect(trial.state).toMatchObject({
      via: 'trial',
      endsAt: bj('2026-11-26T09:00:00').getTime(),
    });
    const ended = run('2026-11-26T09:00:00', newbie);
    expect(ended).toMatchObject({ audience: 'non_vip', inTrial: false });
    expect(ended.recentlyEnded).toEqual({
      reason: 'trial',
      at: bj('2026-11-26T09:00:00').getTime(),
    });
    // 试用开始前注册的老用户没有试用
    expect(run('2026-11-23T10:00:00', oldUser).inTrial).toBe(false);
  });

  it('reports a recent welfare end only for users who were around and only for 7 days', () => {
    expect(run('2026-11-23T10:00:00', oldUser).recentlyEnded).toEqual({
      reason: 'welfare',
      at: bj('2026-11-22T00:00:00').getTime(),
    });
    expect(run('2026-11-29T00:00:00', oldUser).recentlyEnded).toBeNull();
    const newbie = { ...oldUser, createdAt: '2026-11-23T09:00:00+08:00' };
    expect(run('2026-11-23T10:00:00', newbie).recentlyEnded).toBeNull();
  });

  it('lets users through temporarily when facts could not be read', () => {
    const degraded = run('2026-11-25T20:00:00', null);
    expect(degraded.degraded).toBe(true);
    expect(degraded.state).toMatchObject({ kind: 'open', via: null });
  });

  it('describes the rules for the frontend copy', () => {
    expect(run('2026-11-25T20:00:00', oldUser).publicAccess).toEqual({
      via: null,
      audience: 'non_vip',
      trial_hours: 72,
      vip_welcome_days: 5,
      vip_weekly: { weekday: 4, start_minute: 720, duration_minutes: 900 },
    });
    expect(iso('2026-11-26T12:00:00')).toBe('2026-11-26T04:00:00.000Z');
  });
});

describe('stacked personal windows (community reward, VIP welcome)', () => {
  // 新人 11-23 09:00 注册，体验 72h 到 11-26 09:00
  const newbie: FreeZoneAccessFacts = { ...oldUser, createdAt: '2026-11-23T09:00:00+08:00' };
  const covered = (now: string, facts: FreeZoneAccessFacts, cfg = config) =>
    freeZoneCoveredUntil({ config: cfg, now: bj(now), facts });

  it('chains touching windows and stops at gaps', () => {
    const w = (a: number, b: number) => ({ startsAt: a, endsAt: b });
    expect(coveredUntil([w(0, 10), w(10, 20), w(25, 30)], 5)).toBe(20);
    expect(coveredUntil([w(10, 20), w(0, 10)], 0)).toBe(20);
    expect(coveredUntil([w(0, 10)], 10)).toBeNull();
    expect(coveredUntil([], 0)).toBeNull();
  });

  it('extends a join during the trial from the trial end, not from now', () => {
    expect(covered('2026-11-23T09:10:00', newbie)).toBe(bj('2026-11-26T09:00:00').getTime());
    // 体验结束后、老用户：此刻没开放，从现在算
    expect(covered('2026-11-26T10:00:00', newbie)).toBeNull();
    expect(covered('2026-11-25T10:00:00', oldUser)).toBeNull();
    // 福利期里领：接在福利期之后
    expect(covered('2026-11-20T10:00:00', oldUser)).toBe(bj('2026-11-22T00:00:00').getTime());
    // 总开关关着：不顺延
    expect(covered('2026-11-23T09:10:00', newbie, { ...config, enabled: false })).toBeNull();
  });

  it('extends from the end of the VIP welcome and the VIP day', () => {
    const fresh = { ...vipUser, lastVipGrantAt: '2026-11-23T10:00:00+08:00' };
    expect(covered('2026-11-24T09:00:00', fresh)).toBe(bj('2026-11-28T10:00:00').getTime());
    const late = { ...vipUser, lastVipGrantAt: '2026-11-22T00:00:00+08:00' };
    // 开通礼 11-27 00:00 结束、畅聊日 11-26 12:00 到 11-27 03:00：首尾相接取 03:00
    expect(covered('2026-11-26T13:00:00', late)).toBe(bj('2026-11-27T03:00:00').getTime());
  });

  it('opens the community window right after the trial with no gap', () => {
    const joined: FreeZoneAccessFacts = {
      ...newbie,
      communityFreeChat: {
        grantedAt: '2026-11-23T09:10:00+08:00',
        startsAt: '2026-11-26T09:00:00+08:00',
        endsAt: '2026-11-29T09:00:00+08:00',
      },
    };
    const during = run('2026-11-25T09:00:00', joined);
    expect(during.state).toMatchObject({
      via: 'trial',
      endsAt: bj('2026-11-26T09:00:00').getTime(),
    });
    expect(during).toMatchObject({ inTrial: true, inFreeGrant: true });
    const after = run('2026-11-26T09:00:00', joined);
    expect(after.state).toMatchObject({
      via: 'community',
      endsAt: bj('2026-11-29T09:00:00').getTime(),
    });
    expect(after).toMatchObject({ inTrial: false, inFreeGrant: true, audience: 'non_vip' });
    const ended = run('2026-11-29T10:00:00', joined);
    expect(ended.state.kind).toBe('vip_only');
    expect(ended.recentlyEnded).toEqual({
      reason: 'community',
      at: bj('2026-11-29T09:00:00').getTime(),
    });
    // 已经开放的进群畅聊继续顺延后续的领取：下一段从它结束开始
    expect(covered('2026-11-27T00:00:00', joined)).toBe(bj('2026-11-29T09:00:00').getTime());
  });

  it('starts the VIP welcome after the trial and an earlier community window', () => {
    const boughtInTrial: FreeZoneAccessFacts = {
      ...newbie,
      vipValidUntil: '2026-12-31T00:00:00+08:00',
      lastVipGrantAt: '2026-11-24T09:00:00+08:00',
    };
    expect(run('2026-11-25T09:00:00', boughtInTrial).state).toMatchObject({ via: 'trial' });
    expect(run('2026-11-27T09:00:00', boughtInTrial).state).toMatchObject({
      via: 'vip_welcome',
      endsAt: bj('2026-12-01T09:00:00').getTime(),
    });
    const joinedThenBought: FreeZoneAccessFacts = {
      ...boughtInTrial,
      communityFreeChat: {
        grantedAt: '2026-11-23T10:00:00+08:00',
        startsAt: '2026-11-26T09:00:00+08:00',
        endsAt: '2026-11-29T09:00:00+08:00',
      },
    };
    expect(run('2026-11-28T09:00:00', joinedThenBought).state).toMatchObject({
      via: 'community',
    });
    expect(run('2026-11-30T09:00:00', joinedThenBought).state).toMatchObject({
      via: 'vip_welcome',
      endsAt: bj('2026-12-04T09:00:00').getTime(),
    });
    // 先开通、后进群：进群接在开通礼之后（落库的起止），开通礼不再往后挪
    const boughtThenJoined: FreeZoneAccessFacts = {
      ...boughtInTrial,
      communityFreeChat: {
        grantedAt: '2026-11-24T10:00:00+08:00',
        startsAt: '2026-12-01T09:00:00+08:00',
        endsAt: '2026-12-04T09:00:00+08:00',
      },
    };
    expect(run('2026-11-30T09:00:00', boughtThenJoined).state).toMatchObject({
      via: 'vip_welcome',
      endsAt: bj('2026-12-01T09:00:00').getTime(),
    });
    expect(run('2026-12-02T09:00:00', boughtThenJoined).state).toMatchObject({
      via: 'community',
    });
    expect(covered('2026-11-24T10:00:00', boughtInTrial)).toBe(bj('2026-12-01T09:00:00').getTime());
  });

  it('ignores the community window when access is off', () => {
    const joined: FreeZoneAccessFacts = {
      ...oldUser,
      communityFreeChat: {
        grantedAt: '2026-11-24T10:00:00+08:00',
        startsAt: '2026-11-24T10:00:00+08:00',
        endsAt: '2026-11-27T10:00:00+08:00',
      },
    };
    expect(run('2026-11-25T10:00:00', joined).state).toMatchObject({ via: 'community' });
    const off = { ...config, access: { ...config.access, enabled: false } };
    expect(run('2026-11-25T10:00:00', joined, off).state.kind).toBe('hidden');
  });

  it('respects per-user trialHoursOverride across access, publicAccess, recentlyEnded, and extension', () => {
    const cfg36 = { ...config, access: { ...config.access, trial_hours: 36 } };
    const user72: FreeZoneAccessFacts = {
      ...oldUser,
      createdAt: '2026-12-03T10:00:00+08:00',
      trialHoursOverride: 72,
    };
    // 40h 后：36h 基准已到期，但 72h 实验组仍处于试用开放中，且对外文案为 72 小时
    const at40h = run('2026-12-05T02:00:00', user72, cfg36);
    expect(at40h.inTrial).toBe(true);
    expect(at40h.state).toMatchObject({
      kind: 'open',
      via: 'trial',
      endsAt: bj('2026-12-06T10:00:00').getTime(),
    });
    expect(at40h.publicAccess.trial_hours).toBe(72);
    expect(covered('2026-12-04T10:00:00', user72, cfg36)).toBe(bj('2026-12-06T10:00:00').getTime());

    // 75h 后：刚到期，触发 recentlyEnded(trial, +72h)
    const at75h = run('2026-12-06T13:00:00', user72, cfg36);
    expect(at75h.inTrial).toBe(false);
    expect(at75h.recentlyEnded).toEqual({
      reason: 'trial',
      at: bj('2026-12-06T10:00:00').getTime(),
    });
  });
});

describe('manual extension windows (ops CLI)', () => {
  const manual = (startsAt: string, endsAt: string, grantedAt = startsAt) => ({
    grantedAt: `${grantedAt}+08:00`,
    startsAt: `${startsAt}+08:00`,
    endsAt: `${endsAt}+08:00`,
  });

  it('opens during the window, closes after, and counts as a free grant', () => {
    const facts: FreeZoneAccessFacts = {
      ...oldUser,
      manualFreeChat: [manual('2026-11-24T10:00:00', '2026-11-26T10:00:00')],
    };
    const during = run('2026-11-25T10:00:00', facts);
    expect(during.state).toMatchObject({
      via: 'manual',
      endsAt: bj('2026-11-26T10:00:00').getTime(),
    });
    expect(during).toMatchObject({ inFreeGrant: true, audience: 'non_vip' });
    expect(run('2026-11-26T10:00:00', facts).state.kind).toBe('vip_only');
    expect(
      run('2026-11-25T10:00:00', facts, { ...config, access: { ...config.access, enabled: false } })
        .state.kind
    ).toBe('hidden');
  });

  it('chains after the trial and after earlier extensions', () => {
    const newbie: FreeZoneAccessFacts = {
      ...oldUser,
      createdAt: '2026-11-23T09:00:00+08:00',
      manualFreeChat: [
        manual('2026-11-26T09:00:00', '2026-11-28T09:00:00', '2026-11-24T10:00:00'),
        manual('2026-11-28T09:00:00', '2026-11-29T09:00:00', '2026-11-25T10:00:00'),
      ],
    };
    expect(freeZoneCoveredUntil({ config, now: bj('2026-11-24T10:00:00'), facts: newbie })).toBe(
      bj('2026-11-29T09:00:00').getTime()
    );
    expect(run('2026-11-27T00:00:00', newbie).state).toMatchObject({ via: 'manual' });
  });

  it('pushes the VIP welcome after a manual window granted before the purchase', () => {
    const facts: FreeZoneAccessFacts = {
      ...vipUser,
      lastVipGrantAt: '2026-11-23T10:00:00+08:00',
      manualFreeChat: [manual('2026-11-23T09:00:00', '2026-11-25T09:00:00', '2026-11-23T09:00:00')],
    };
    expect(run('2026-11-24T10:00:00', facts).state).toMatchObject({ via: 'manual' });
    expect(run('2026-11-26T10:00:00', facts).state).toMatchObject({
      via: 'vip_welcome',
    });
  });
});

describe('in-window renewal welcome (2026-12-18)', () => {
  // 生产口径：周四 12:00 起 24 小时；2026-12-24、12-31 是周四
  const prodLike = FreeZoneConfigSchema.parse({
    ...config,
    access: {
      ...config.access,
      vip_weekly: { weekday: 4, start_minute: 720, duration_minutes: 1440 },
    },
  });
  const renewedOnVipDay: FreeZoneAccessFacts = {
    ...oldUser,
    vipValidUntil: '2027-01-27T10:00:00+08:00',
    lastVipGrantAt: '2026-12-24T15:00:00+08:00',
    lastVipGrantRenewal: { freeChatDays: 6 },
  };
  const at = (now: string, facts: FreeZoneAccessFacts) => run(now, facts, prodLike).state;

  it('starts the 6 days after the VIP day and runs on to the next VIP day end', () => {
    const chainEnd = bj('2027-01-01T12:00:00').getTime();
    expect(at('2026-12-24T16:00:00', renewedOnVipDay)).toEqual({
      kind: 'open',
      via: 'vip_weekly',
      endsAt: chainEnd,
    });
    expect(at('2026-12-27T10:00:00', renewedOnVipDay)).toEqual({
      kind: 'open',
      via: 'vip_welcome',
      endsAt: chainEnd,
    });
    expect(at('2026-12-31T13:00:00', renewedOnVipDay)).toMatchObject({
      kind: 'open',
      endsAt: chainEnd,
    });
    expect(at('2027-01-01T12:00:00', renewedOnVipDay).kind).toBe('vip_waiting');
  });

  it('counts renewal days from payment outside the VIP day', () => {
    const renewedMonday = {
      ...renewedOnVipDay,
      lastVipGrantAt: '2026-12-21T10:00:00+08:00',
    };
    expect(at('2026-12-22T10:00:00', renewedMonday)).toEqual({
      kind: 'open',
      via: 'vip_welcome',
      endsAt: bj('2026-12-27T10:00:00').getTime(),
    });
  });

  it('keeps ordinary purchases at 5 days from payment even on the VIP day', () => {
    const boughtOnVipDay = { ...renewedOnVipDay, lastVipGrantRenewal: null };
    expect(at('2026-12-27T10:00:00', boughtOnVipDay)).toEqual({
      kind: 'open',
      via: 'vip_welcome',
      endsAt: bj('2026-12-29T15:00:00').getTime(),
    });
    expect(at('2026-12-30T10:00:00', boughtOnVipDay).kind).toBe('vip_waiting');
  });
});
