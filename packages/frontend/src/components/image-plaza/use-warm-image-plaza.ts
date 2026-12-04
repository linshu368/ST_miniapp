'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { prefetchImagePlazaFeed } from '@/lib/api/image-plaza';
import { canPrefetchInBackground } from '@/lib/background-prefetch';
import { afterEntryBackground } from '@/lib/entry-phase';

/** 入口页空闲后预取影像首屏列表：从小说切到影像时不等白屏；弱网/省流量时不预取。 */
export function useWarmImagePlaza() {
  const queryClient = useQueryClient();
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let idleHandle: number | undefined;
    void afterEntryBackground().then(() => {
      if (cancelled || !canPrefetchInBackground()) return;
      const run = () => {
        idleHandle = undefined;
        if (!cancelled && canPrefetchInBackground()) void prefetchImagePlazaFeed(queryClient);
      };
      if (typeof window.requestIdleCallback === 'function') {
        idleHandle = window.requestIdleCallback(run, { timeout: 1500 });
      } else {
        timer = window.setTimeout(run, 300);
      }
    });
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      if (idleHandle !== undefined && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleHandle);
      }
    };
  }, [queryClient]);
}
