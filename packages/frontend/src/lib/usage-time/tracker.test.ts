import { describe, expect, it } from 'vitest';
import { USAGE_IDLE_MS, UsageTimeTracker, usageAreaForPath } from './tracker';

describe('usageAreaForPath', () => {
  it.each([
    ['/chat/abc', 'chat'],
    ['/chat/abc/voice/m1', 'chat'],
    ['/chats', 'chat_list'],
    ['/characters', 'lobby'],
    ['/creators/u1', 'lobby'],
    ['/wishes/w1', 'wishes'],
    ['/novels/n1/read', 'novel_read'],
    ['/novels/n1/read/', 'novel_read'],
    ['/novels', 'novel_store'],
    ['/create/studio/c1', 'image'],
    ['/creation/characters/new', 'creation'],
    ['/profile/recharge/o1', 'recharge'],
    ['/vip', 'recharge'],
    ['/profile/messages', 'profile'],
    ['/dramas', 'other'],
    [null, 'other'],
  ] as const)('%s → %s', (path, area) => {
    expect(usageAreaForPath(path)).toBe(area);
  });
});

describe('UsageTimeTracker', () => {
  it('counts visible active time per area and keeps sub-second remainders', () => {
    const tracker = new UsageTimeTracker('chat', 0, true);
    tracker.tick(5_000);
    tracker.tick(10_500);
    tracker.setArea('lobby', 12_000);
    tracker.tick(15_000);
    expect(tracker.takeReport()).toEqual([
      { area: 'chat', seconds: 12 },
      { area: 'lobby', seconds: 3 },
    ]);
    tracker.tick(15_600);
    expect(tracker.takeReport()).toEqual([]);
    tracker.tick(16_000);
    expect(tracker.takeReport()).toEqual([{ area: 'lobby', seconds: 1 }]);
  });

  it('stops after the idle window and resumes on interaction', () => {
    const tracker = new UsageTimeTracker('novel_read', 0, true);
    for (let t = 5_000; t <= 300_000; t += 5_000) tracker.tick(t);
    expect(tracker.takeReport()).toEqual([{ area: 'novel_read', seconds: USAGE_IDLE_MS / 1000 }]);
    tracker.interact(300_000);
    tracker.tick(305_000);
    expect(tracker.takeReport()).toEqual([{ area: 'novel_read', seconds: 5 }]);
  });

  it('does not count hidden time or a frozen timer gap', () => {
    const tracker = new UsageTimeTracker('chat', 0, true);
    tracker.tick(4_000);
    tracker.setVisible(false, 6_000);
    tracker.tick(60_000);
    tracker.setVisible(true, 600_000);
    tracker.tick(605_000);
    tracker.tick(665_000);
    // 4 + 2（切后台前）+ 5 + 封顶 10（定时器冻结 60 秒只记 10 秒）
    expect(tracker.takeReport()).toEqual([{ area: 'chat', seconds: 21 }]);
  });
});
