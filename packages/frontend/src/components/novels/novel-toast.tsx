'use client';

import { useEffect } from 'react';

import { useNovelToastStore } from '@/stores/novel-toast-store';
import { cn } from '@/lib/utils';

export function NovelToast() {
  const { message, seq, clear } = useNovelToastStore();
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => clear(seq), 1_600);
    return () => window.clearTimeout(timer);
  }, [message, seq, clear]);
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'pointer-events-none fixed left-1/2 top-[calc(env(safe-area-inset-top)+5.5rem)] z-[70] -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-popover px-4 py-2 text-xs text-foreground shadow-lg transition-opacity duration-200 motion-reduce:transition-none',
        message ? 'opacity-100' : 'opacity-0'
      )}
    >
      {message}
    </div>
  );
}
