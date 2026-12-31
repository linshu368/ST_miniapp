'use client';

import { useEffect, useRef } from 'react';

/**
 * 用户滑近列表底部时才往下补，而不是在空闲帧定时补：定时补会在路由 transition 渲染让出主线程的间隙里
 * 触发默认优先级的 setState，同步挂一批卡并打断导航，表现为底部 tab 高亮已变但页面不跳转。
 * 每补一批 onReach 都会换新、重建观察器；哨兵仍在范围内就继续补，直到它被推到范围之外。
 */
export function useLobbySentinel(active: boolean, rootMargin: string, onReach: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    if (typeof IntersectionObserver === 'undefined') {
      // Even an older WebView waits for scroll demand before downloading the tail.
      const onScroll = () => {
        if (node.getBoundingClientRect().top <= window.innerHeight + 250) onReach();
      };
      window.addEventListener('scroll', onScroll, { passive: true });
      return () => window.removeEventListener('scroll', onScroll);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onReach();
      },
      { rootMargin }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [active, rootMargin, onReach]);
  return ref;
}
