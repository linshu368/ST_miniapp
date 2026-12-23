'use client';

import { useSyncExternalStore } from 'react';

/** 「我的」页入口点开、宿主负责播放：两处不在一棵树上，用一个小开关连起来。 */
let open = false;
const listeners = new Set<() => void>();

export function setYearReviewOpen(next: boolean): void {
  if (open === next) return;
  open = next;
  listeners.forEach((listener) => listener());
}

export function useYearReviewOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
    () => false
  );
}
