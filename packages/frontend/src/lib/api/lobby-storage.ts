'use client';

import { CharacterSummarySchema, type CharacterSummary } from '@miniapp/shared';

import { isExpiredSignedAvatarUrl } from '@/lib/supabase-image';

const MAX_AGE_MS = 24 * 60 * 60_000;
// 早先每个列表都存整份目录，两份就占掉 localStorage 大半，不清掉会一直占着。
const OBSOLETE_KEYS = [
  'miniapp:lobby-characters:v4:latest',
  'miniapp:lobby-characters:v5:recommended',
  ...['recommended', 'daily', 'weekly', 'monthly', 'latest'].map(
    (sort) => `miniapp:lobby-worlds:v1:${sort}`
  ),
];

interface StoredList {
  characters: CharacterSummary[];
  order?: string[];
}

/** 上次存下的列表开头；过期、损坏或读不了都当没有。封面签名过期的先留空，等新的来。 */
export function readStoredLobbyList(key: string): StoredList | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return undefined;
    const cached = JSON.parse(raw) as { savedAt?: number; data?: StoredList };
    const characters = CharacterSummarySchema.array().safeParse(cached.data?.characters);
    const ageMs = Date.now() - (cached.savedAt ?? NaN);
    if (!characters.success || !(ageMs >= 0 && ageMs <= MAX_AGE_MS)) {
      window.localStorage.removeItem(key);
      return undefined;
    }
    const order = cached.data?.order;
    return {
      characters: characters.data.map((card) =>
        isExpiredSignedAvatarUrl(card.avatar_url, ageMs) ? { ...card, avatar_url: '' } : card
      ),
      ...(Array.isArray(order) ? { order: order.filter((id) => typeof id === 'string') } : {}),
    };
  } catch {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* Storage is optional. */
    }
    return undefined;
  }
}

const pending = new Map<string, StoredList>();
let scheduled = false;

function flush(): void {
  scheduled = false;
  try {
    OBSOLETE_KEYS.forEach((key) => window.localStorage.removeItem(key));
    for (const [key, data] of pending)
      window.localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    // 隐私模式或 quota 满时只使用 React Query 内存缓存。
  }
  pending.clear();
}

/** 同步写 localStorage 会和列表渲染、切换动画挤在同一帧，推迟到空闲；同一个 key 只写最后一份。 */
export function storeLobbyListWhenIdle(key: string, data: StoredList): void {
  pending.set(key, data);
  if (scheduled) return;
  scheduled = true;
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(flush, { timeout: 3000 });
  } else {
    window.setTimeout(flush, 500);
  }
}
