import { describe, expect, it } from 'vitest';
import type { EntryNotificationDigestData, NotificationItem } from '@miniapp/shared';

import {
  isReturningUserForLaunch,
  recordAccountVisit,
  recordEntryPopupDismissed,
  readEntryNoticeSeenState,
  selectEntryPopupContent,
} from './entry-popup-state';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

function makeItem(id: string, publishedAt: string, isRead = false): NotificationItem {
  return {
    id,
    scope: 'official',
    category: 'announcement',
    title: `Title ${id}`,
    body: `Body ${id}`,
    published_at: publishedAt,
    created_at: publishedAt,
    is_read: isRead,
  };
}

describe('entry-popup-state returning user detection', () => {
  it('treats brand-new user on first launch as non-returning, and second launch as returning', () => {
    const local = createMemoryStorage();
    const session1 = createMemoryStorage();
    const createdAt = '2026-12-10T10:00:00.000Z';
    const t1 = Date.parse('2026-12-10T10:00:30.000Z');

    // 1st visit, account just created -> false
    expect(isReturningUserForLaunch('u1', createdAt, t1, local, session1)).toBe(false);
    // Even if user stays 20 minutes in the SAME first session, latch keeps it false
    expect(isReturningUserForLaunch('u1', createdAt, t1 + 20 * 60_000, local, session1)).toBe(
      false
    );

    // 2nd launch (fresh sessionStorage), even 2 minutes after signup -> returning!
    const session2 = createMemoryStorage();
    expect(isReturningUserForLaunch('u1', createdAt, t1 + 2 * 60_000, local, session2)).toBe(true);
  });

  it('treats an existing veteran account as returning immediately on a fresh device', () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const createdAt = '2026-11-01T00:00:00.000Z';
    const now = Date.parse('2026-12-10T10:00:00.000Z');

    expect(isReturningUserForLaunch('veteran', createdAt, now, local, session)).toBe(true);
  });

  it('does not double count reloads within the same session', () => {
    const local = createMemoryStorage();
    const session = createMemoryStorage();
    const first = recordAccountVisit('u2', 1000, local, session);
    const reload = recordAccountVisit('u2', 5000, local, session);
    expect(first.visits).toBe(1);
    expect(reload.visits).toBe(1);
    expect(reload.lastSessionId).toBe(first.lastSessionId);
  });
});

describe('entry-popup-state unread selection and watermark', () => {
  it('returns null when there are no unread messages', () => {
    const digest: EntryNotificationDigestData = {
      account_created_at: '2026-11-01T00:00:00.000Z',
      unread: [],
      history: [makeItem('old-1', '2026-12-01T00:00:00.000Z', true)],
      total_unread: 0,
    };
    expect(selectEntryPopupContent(digest, { dismissedIds: [], watermarkMs: 0 })).toBeNull();
  });

  it('shows up to top 3 unread items and keeps older items folded in history', () => {
    const u1 = makeItem('u1', '2026-12-10T12:00:00.000Z');
    const u2 = makeItem('u2', '2026-12-10T11:00:00.000Z');
    const u3 = makeItem('u3', '2026-12-10T10:00:00.000Z');
    const h1 = makeItem('h1', '2026-12-09T10:00:00.000Z', false);
    const h2 = makeItem('h2', '2026-12-08T10:00:00.000Z', true);
    const digest: EntryNotificationDigestData = {
      account_created_at: '2026-11-01T00:00:00.000Z',
      unread: [u1, u2, u3],
      history: [h1, h2],
      total_unread: 4,
    };

    const selected = selectEntryPopupContent(digest, { dismissedIds: [], watermarkMs: 0 });
    expect(selected?.unread.map((i) => i.id)).toEqual(['u1', 'u2', 'u3']);
    expect(selected?.history.map((i) => i.id)).toEqual(['h1', 'h2']);

    // Dismissing records watermark at u1's timestamp and saves dismissed ids
    const local = createMemoryStorage();
    const seen = recordEntryPopupDismissed('u-scope', selected!.unread, [], local);
    expect(readEntryNoticeSeenState('u-scope', local)).toEqual(seen);

    // Next visit: only older unread h1 remains on server -> watermark prevents nagging
    const nextDigest: EntryNotificationDigestData = {
      account_created_at: '2026-11-01T00:00:00.000Z',
      unread: [h1],
      history: [u1, u2, u3, h2].map((i) => ({ ...i, is_read: true })),
      total_unread: 1,
    };
    expect(selectEntryPopupContent(nextDigest, seen)).toBeNull();

    // When a brand-new announcement arrives after watermark -> pops up again!
    const brandNew = makeItem('u-new', '2026-12-10T15:00:00.000Z');
    const freshDigest: EntryNotificationDigestData = {
      account_created_at: '2026-11-01T00:00:00.000Z',
      unread: [brandNew, h1],
      history: [u1, u2, u3].map((i) => ({ ...i, is_read: true })),
      total_unread: 2,
    };
    const nextPopup = selectEntryPopupContent(freshDigest, seen);
    expect(nextPopup?.unread.map((i) => i.id)).toEqual(['u-new', 'h1']);
  });
});
