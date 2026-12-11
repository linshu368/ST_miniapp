'use client';

import { ArrowUpToLine } from 'lucide-react';
import { useEffect, useState } from 'react';

import { cn } from '@/lib/utils';

export const LOBBY_BACK_TO_TOP_THRESHOLD = 420;

export function scrollLobbyToTop(): void {
  if (typeof window === 'undefined') return;
  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion) {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    return;
  }
  const viewportHeight = window.innerHeight || 720;
  const maxSmoothDistance = Math.max(900, Math.round(viewportHeight * 2.2));
  if (window.scrollY > maxSmoothDistance) {
    // 刷到几百张卡深处时先瞬移到约一屏高度，再短距离平滑滚顶，避免长距离解码几十排海报掉帧。
    window.scrollTo({
      top: Math.round(viewportHeight * 0.9),
      left: 0,
      behavior: 'auto',
    });
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    });
    return;
  }
  window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
}

export function LobbyBackToTop({ hidden = false }: { hidden?: boolean }) {
  const [scrolledDeep, setScrolledDeep] = useState(false);

  useEffect(() => {
    const sync = () => {
      const next = window.scrollY > LOBBY_BACK_TO_TOP_THRESHOLD;
      setScrolledDeep((prev) => (prev === next ? prev : next));
    };
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    return () => window.removeEventListener('scroll', sync);
  }, []);

  if (!scrolledDeep || hidden) return null;

  return (
    <button
      type="button"
      aria-label="回到顶部"
      onClick={scrollLobbyToTop}
      className={cn(
        'fixed bottom-[calc(var(--app-nav-space)+1.125rem)] right-3.5 z-30 flex size-11 items-center justify-center rounded-full border border-primary/30 bg-popover/90 text-primary shadow-[0_8px_24px_-6px_rgba(0,0,0,0.55)] backdrop-blur-md transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:right-6 dark:bg-[#242024]/92'
      )}
    >
      <ArrowUpToLine className="size-4" strokeWidth={2} aria-hidden />
    </button>
  );
}
