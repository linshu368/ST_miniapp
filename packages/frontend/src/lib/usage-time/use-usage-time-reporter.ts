'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { uploadUsageTime } from '@/lib/api/telemetry';
import { USAGE_FLUSH_MS, USAGE_TICK_MS, UsageTimeTracker, usageAreaForPath } from './tracker';

/** 只记时间戳，不读事件内容；capture 阶段能收到不冒泡的元素内滚动。 */
const INTERACTION_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

/** 前台各板块有效使用时长：每 60 秒、切后台和关页时上报；失败静默丢弃，不影响产品。 */
export function useUsageTimeReporter(): void {
  const pathname = usePathname();
  const trackerRef = useRef<UsageTimeTracker | null>(null);

  useEffect(() => {
    const tracker = new UsageTimeTracker(
      usageAreaForPath(window.location.pathname),
      Date.now(),
      document.visibilityState === 'visible'
    );
    trackerRef.current = tracker;
    const flush = () => {
      tracker.tick(Date.now());
      const items = tracker.takeReport();
      if (items.length > 0) void uploadUsageTime(items).catch(() => undefined);
    };
    const onInteract = () => tracker.interact(Date.now());
    const onVisibility = () => {
      const visible = document.visibilityState === 'visible';
      tracker.setVisible(visible, Date.now());
      if (!visible) flush();
    };
    const onPageHide = () => {
      tracker.setVisible(false, Date.now());
      flush();
    };
    const listenerOptions = { capture: true, passive: true } as const;
    for (const type of INTERACTION_EVENTS)
      window.addEventListener(type, onInteract, listenerOptions);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    const tickTimer = window.setInterval(() => tracker.tick(Date.now()), USAGE_TICK_MS);
    const flushTimer = window.setInterval(flush, USAGE_FLUSH_MS);
    return () => {
      window.clearInterval(tickTimer);
      window.clearInterval(flushTimer);
      for (const type of INTERACTION_EVENTS) {
        window.removeEventListener(type, onInteract, listenerOptions);
      }
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      flush();
      trackerRef.current = null;
    };
  }, []);

  useEffect(() => {
    trackerRef.current?.setArea(usageAreaForPath(pathname), Date.now());
  }, [pathname]);
}
