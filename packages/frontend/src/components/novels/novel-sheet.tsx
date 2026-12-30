'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

import { useTelegramBackButton } from '@/lib/telegram';
import { cn } from '@/lib/utils';

const DRAG_INTENT_PX = 6;
const FLICK_SPEED = 0.6; // px/ms
const ANIMATION_MS = 260;

/** 内容在顶部时任意位置下拖收起：跟手，过 1/4 或快速下划就收，否则弹回；拖过后吞掉这次点击 */
function useSheetDragDismiss(
  panel: React.RefObject<HTMLDivElement | null>,
  body: React.RefObject<HTMLDivElement | null>,
  mounted: boolean,
  onCloseRef: React.MutableRefObject<() => void>
) {
  useEffect(() => {
    const el = panel.current;
    if (!mounted || !el) return;
    let start: { x: number; y: number; t: number } | null = null;
    let dragging = false;
    let dy = 0;
    let suppressClick = false;

    const reset = () => {
      el.style.transition = '';
      el.style.transform = '';
    };
    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      const touch = event.touches[0]!;
      start = { x: touch.clientX, y: touch.clientY, t: performance.now() };
      dragging = false;
      dy = 0;
    };
    const onMove = (event: TouchEvent) => {
      if (!start || event.touches.length !== 1) return;
      const touch = event.touches[0]!;
      const dx = touch.clientX - start.x;
      const d = touch.clientY - start.y;
      if (!dragging) {
        const atTop = (body.current?.scrollTop ?? 0) <= 0;
        if (d > DRAG_INTENT_PX && Math.abs(d) > Math.abs(dx) && atTop) {
          dragging = true;
          el.style.transition = 'none';
        } else if (Math.abs(d) > DRAG_INTENT_PX || Math.abs(dx) > DRAG_INTENT_PX) {
          start = null; // 这一下是滚动或横滑，不接管
          return;
        } else return;
      }
      event.preventDefault();
      dy = Math.max(0, d);
      el.style.transform = `translateY(${dy}px)`;
    };
    const onEnd = () => {
      if (!start) return;
      const elapsed = Math.max(1, performance.now() - start.t);
      start = null;
      if (!dragging) return;
      dragging = false;
      suppressClick = true;
      window.setTimeout(() => (suppressClick = false), 0);
      if (dy > el.offsetHeight / 4 || (dy > 30 && dy / elapsed > FLICK_SPEED)) {
        el.style.transition = '';
        el.style.transform = '';
        onCloseRef.current();
      } else reset();
    };
    const onClickCapture = (event: MouseEvent) => {
      if (suppressClick) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', reset);
    el.addEventListener('click', onClickCapture, true);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', reset);
      el.removeEventListener('click', onClickCapture, true);
    };
  }, [mounted, panel, body, onCloseRef]);
}

/**
 * 小说用的底部面板：详情、目录、全部标签、阅读设置。
 * 减少摩擦：内容滚到顶时在面板任意位置下拖都能收起（跟手，过 1/4 或快速下划就收，否则弹回）；
 * 点遮罩收；Telegram 返回键 / Esc 先关面板；拖动后不误触按钮；尊重减少动态效果。
 */
export function NovelSheet({
  open,
  onClose,
  label,
  children,
  lightMask = false,
  className,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
  /** 阅读设置用淡遮罩：改字号背景时看得到正文 */
  lightMask?: boolean;
  className?: string;
}) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useTelegramBackButton(open ? onClose : null, 'dialog');

  useEffect(() => {
    if (open) {
      setMounted(true);
      const frame = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(frame);
    }
    setShown(false);
    const timer = window.setTimeout(() => setMounted(false), ANIMATION_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useSheetDragDismiss(panel, body, mounted, onCloseRef);

  if (!mounted) return null;
  return (
    <div className="fixed inset-0 z-[60]" role="presentation">
      <div
        aria-hidden
        onClick={onClose}
        className={cn(
          'absolute inset-0 transition-opacity duration-200 motion-reduce:transition-none',
          lightMask ? 'bg-black/10' : 'bg-black/55',
          shown ? 'opacity-100' : 'opacity-0'
        )}
      />
      <div
        ref={panel}
        data-sheet="bottom"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={cn(
          'absolute inset-x-0 bottom-0 mx-auto flex max-h-[86dvh] w-full max-w-screen-sm flex-col rounded-t-[20px] border-t border-border bg-card text-foreground shadow-2xl',
          'transition-transform duration-[260ms] ease-[cubic-bezier(0.2,0.8,0.2,1)] motion-reduce:transition-none',
          shown ? 'translate-y-0' : 'translate-y-full',
          className
        )}
      >
        <div className="flex shrink-0 justify-center pb-1.5 pt-2.5 pc:invisible" aria-hidden>
          <span className="h-1 w-10 rounded-full bg-foreground/20" />
        </div>
        <div
          ref={body}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
        >
          {children}
        </div>
      </div>
    </div>
  );
}
