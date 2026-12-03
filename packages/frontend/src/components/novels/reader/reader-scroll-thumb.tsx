'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

/** 正文容器的上内边距（pt-16）：章首贴着顶栏下沿算 0 */
const TOP_PAD = 64;
const THUMB_H = 44;
/** 触控区比细线上下各多出一截，手指不用对得很准 */
const HIT_EXTRA = 14;
const HIDE_MS = 1500;

/** 视野顶部所在的章（与 reader-scroll-view 的 readLocation 同一判定） */
function currentSection(box: HTMLElement): HTMLElement | null {
  let current: HTMLElement | null = null;
  for (const section of box.querySelectorAll<HTMLElement>('[data-chapter]'))
    if (section.offsetTop - TOP_PAD <= box.scrollTop + 40) current = section;
  return current ?? box.querySelector<HTMLElement>('[data-chapter]');
}

/** 本章滚动区间：章首贴顶栏 = 0，章尾露到屏幕底 = 1 */
function chapterSpan(box: HTMLElement, section: HTMLElement) {
  return {
    start: section.offsetTop - TOP_PAD,
    range: Math.max(1, section.offsetHeight - box.clientHeight + TOP_PAD),
  };
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

type DragState = { section: HTMLElement; grab: number } | null;

/** 按住细线拖：锁定按下时的那一章，按手指位置换算章内进度并滚过去 */
function useThumbDrag(
  box: React.RefObject<HTMLDivElement | null>,
  track: React.RefObject<HTMLDivElement | null>,
  drag: React.MutableRefObject<DragState>,
  place: (fraction?: number) => void,
  poke: () => void
) {
  const [dragging, setDragging] = useState(false);
  const end = () => {
    drag.current = null;
    setDragging(false);
    place();
    poke();
  };
  const handlers = {
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      const section = box.current ? currentSection(box.current) : null;
      if (!section) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      // 记住按在细线的哪一处，拖动时不跳
      const rect = event.currentTarget.getBoundingClientRect();
      drag.current = { section, grab: event.clientY - (rect.top + HIT_EXTRA + THUMB_H / 2) };
      setDragging(true);
    },
    onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
      const el = box.current;
      const current = drag.current;
      const rect = track.current?.getBoundingClientRect();
      if (!el || !current || !rect) return;
      const f = clamp01(
        (event.clientY - current.grab - rect.top - THUMB_H / 2) / Math.max(1, rect.height - THUMB_H)
      );
      const { start, range } = chapterSpan(el, current.section);
      el.scrollTop = start + f * range;
      place(f);
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
  return { dragging, handlers };
}

/**
 * 上下滚动的位置滑块（细线）：只管当前章内读到哪。滚动时出现、停下 1.5 秒收起，菜单展开时常驻；
 * 只有按住细线本身才拖（右边缘正常滑屏不误触），拖动时变粗变金、左侧气泡显示百分比。
 * 位置直接写 transform，不随滚动重渲染。
 */
export function ReaderScrollThumb({
  box,
  pinned,
}: {
  box: React.RefObject<HTMLDivElement | null>;
  pinned: boolean;
}) {
  const track = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const drag = useRef<DragState>(null);
  const hideTimer = useRef(0);
  const [recent, setRecent] = useState(false);

  const place = useCallback(
    (fraction?: number) => {
      const el = box.current;
      const section = drag.current?.section ?? (el ? currentSection(el) : null);
      if (!el || !section || !track.current || !handle.current) return;
      const { start, range } = chapterSpan(el, section);
      const f = fraction ?? clamp01((el.scrollTop - start) / range);
      const y = f * Math.max(0, track.current.clientHeight - THUMB_H);
      handle.current.style.transform = `translateY(${y - HIT_EXTRA}px)`;
      if (bubble.current) bubble.current.textContent = `${Math.round(f * 100)}%`;
    },
    [box]
  );

  const poke = useCallback(() => {
    setRecent(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setRecent(false), HIDE_MS);
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let frame = 0;
    const onScroll = () => {
      poke();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => place());
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    place();
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(hideTimer.current);
      el.removeEventListener('scroll', onScroll);
    };
  }, [box, place, poke]);

  // 菜单呼出时可能还没滚动过：补一次定位
  useEffect(() => {
    if (pinned) place();
  }, [pinned, place]);

  const { dragging, handlers } = useThumbDrag(box, track, drag, place, poke);

  const visible = recent || pinned || dragging;
  return (
    <div
      ref={track}
      aria-hidden
      className="pointer-events-none absolute bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-0 top-[calc(4.5rem+env(safe-area-inset-top))] z-[9] w-11"
    >
      <div
        ref={handle}
        data-reader-thumb
        {...handlers}
        className={cn(
          'absolute right-0 top-0 w-11 touch-none transition-opacity duration-200 motion-reduce:transition-none',
          visible ? 'pointer-events-auto opacity-100' : 'opacity-0'
        )}
        style={{ height: THUMB_H + HIT_EXTRA * 2 }}
      >
        <div
          className={cn(
            'absolute right-[3px] rounded-full transition-[width,background-color,opacity] duration-150 motion-reduce:transition-none',
            dragging ? 'w-1.5 bg-primary' : 'w-1 bg-current opacity-30'
          )}
          style={{ top: HIT_EXTRA, height: THUMB_H }}
        />
        <span
          ref={bubble}
          data-reader-thumb-percent
          className={cn(
            'absolute right-10 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-lg bg-black/85 px-2.5 py-1 text-xs tabular-nums text-white transition-opacity duration-150',
            dragging ? 'opacity-100' : 'opacity-0'
          )}
        />
      </div>
    </div>
  );
}
