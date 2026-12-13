'use client';

import { useCreatorAssistantContextStore } from '@/stores/creator-assistant-context-store';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cn } from '@/lib/utils';

const FAB_SIZE = 56;
const EDGE_GAP = 12;
const SAFE_TOP = 64;
const SAFE_BOTTOM = 96;
const POS_STORAGE_KEY = 'st_creator_assistant_fab_pos_v1';
const BUBBLE_SEEN_KEY = 'st_creator_assistant_bubble_seen_v1';

interface SavedFabPos {
  side: 'left' | 'right';
  yRatio: number;
}

function readSavedPos(): SavedFabPos {
  if (typeof window === 'undefined') return { side: 'right', yRatio: 0.78 };
  try {
    const raw = window.localStorage.getItem(POS_STORAGE_KEY);
    if (!raw) return { side: 'right', yRatio: 0.78 };
    const parsed = JSON.parse(raw) as Partial<SavedFabPos>;
    const side = parsed.side === 'left' ? 'left' : 'right';
    const yRatio =
      typeof parsed.yRatio === 'number' && parsed.yRatio >= 0.08 && parsed.yRatio <= 0.92
        ? parsed.yRatio
        : 0.78;
    return { side, yRatio };
  } catch {
    return { side: 'right', yRatio: 0.78 };
  }
}

function clampY(y: number, viewportHeight: number): number {
  const maxY = Math.max(SAFE_TOP, viewportHeight - SAFE_BOTTOM - FAB_SIZE);
  return Math.max(SAFE_TOP, Math.min(maxY, y));
}

function edgeX(side: 'left' | 'right', viewportWidth: number, docked: boolean): number {
  if (docked) {
    return side === 'right' ? viewportWidth - FAB_SIZE * 0.62 : -FAB_SIZE * 0.38;
  }
  return side === 'right' ? viewportWidth - FAB_SIZE - EDGE_GAP : EDGE_GAP;
}

function savePos(side: 'left' | 'right', snappedY: number) {
  try {
    const yRatio = Math.min(0.92, Math.max(0.08, snappedY / Math.max(1, window.innerHeight)));
    window.localStorage.setItem(POS_STORAGE_KEY, JSON.stringify({ side, yRatio }));
  } catch {
    /* ignore */
  }
}

function tryMarkFirstBubbleSeen(): boolean {
  try {
    if (window.localStorage.getItem(BUBBLE_SEEN_KEY)) return false;
    window.localStorage.setItem(BUBBLE_SEEN_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

function useFabDragAndDock(onOpen: () => void) {
  const [mounted, setMounted] = useState(false);
  const [side, setSide] = useState<'left' | 'right'>('right');
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [docked, setDocked] = useState(false);
  const [keyboardHidden, setKeyboardHidden] = useState(false);
  const [showBubble, setShowBubble] = useState(false);

  const idleTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);

  const scheduleDock = (targetSide: 'left' | 'right', targetY: number) => {
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = window.setTimeout(() => {
      setDocked(true);
      setPos({ x: edgeX(targetSide, window.innerWidth, true), y: targetY });
    }, 3500);
  };

  useEffect(() => {
    const saved = readSavedPos();
    const y = clampY(window.innerHeight * saved.yRatio, window.innerHeight);
    setSide(saved.side);
    setPos({ x: edgeX(saved.side, window.innerWidth, false), y });
    setMounted(true);

    if (tryMarkFirstBubbleSeen()) {
      setShowBubble(true);
      window.setTimeout(() => setShowBubble(false), 3200);
    }

    scheduleDock(saved.side, y);

    const onResize = () => {
      const vv = window.visualViewport;
      setKeyboardHidden(Boolean(vv && window.innerHeight - vv.height > 150));
      setPos((prev) => ({
        x: edgeX(saved.side, window.innerWidth, false),
        y: clampY(prev.y, window.innerHeight),
      }));
    };
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    return () => {
      if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    setShowBubble(false);
    const currentX = docked ? edgeX(side, window.innerWidth, false) : pos.x;
    if (docked) {
      setDocked(false);
      setPos({ x: currentX, y: pos.y });
    }
    setDragging(true);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: currentX,
      originY: pos.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) state.moved = true;
    const nextX = Math.max(4, Math.min(window.innerWidth - FAB_SIZE - 4, state.originX + dx));
    setPos({ x: nextX, y: clampY(state.originY + dy, window.innerHeight) });
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (!state.moved) return onOpen();
    const nextSide: 'left' | 'right' =
      pos.x + FAB_SIZE / 2 < window.innerWidth / 2 ? 'left' : 'right';
    const snappedY = clampY(pos.y, window.innerHeight);
    setSide(nextSide);
    setPos({ x: edgeX(nextSide, window.innerWidth, false), y: snappedY });
    savePos(nextSide, snappedY);
    scheduleDock(nextSide, snappedY);
  };

  return {
    mounted,
    side,
    pos,
    dragging,
    docked,
    keyboardHidden,
    showBubble,
    onPointerDown,
    onPointerMove,
    onPointerUp,
  };
}

export function CreatorAssistantFab({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const fab = useFabDragAndDock(onOpen);
  const pageHidden = useCreatorAssistantContextStore((state) => state.fabHidden);
  if (!fab.mounted || open || fab.keyboardHidden || pageHidden) return null;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="打开写卡助手"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      onPointerDown={fab.onPointerDown}
      onPointerMove={fab.onPointerMove}
      onPointerUp={fab.onPointerUp}
      onPointerCancel={fab.onPointerUp}
      style={{ left: fab.pos.x, top: fab.pos.y }}
      className={cn(
        'fixed z-40 select-none touch-none outline-none',
        fab.dragging
          ? 'scale-105 cursor-grabbing transition-none'
          : 'cursor-grab transition-[left,top,opacity,transform] duration-300 ease-out',
        fab.docked && !fab.dragging && 'opacity-75'
      )}
    >
      {fab.showBubble ? (
        <div
          className={cn(
            'pointer-events-none absolute top-1/2 -translate-y-1/2 whitespace-nowrap rounded-2xl border border-primary/40 bg-card px-3 py-1.5 text-xs text-foreground shadow-lg',
            fab.side === 'right' ? 'right-[64px]' : 'left-[64px]'
          )}
        >
          写卡有疑问？点我问 👋
        </div>
      ) : null}

      <div className="relative size-[56px] rounded-full bg-gradient-to-br from-[#f5dbb3] via-[#d7b082] to-[#966a3c] p-[2.5px] shadow-[0_8px_24px_rgba(0,0,0,0.42)]">
        <div className="size-full overflow-hidden rounded-full bg-[#261e24]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/creator-assistant-avatar.jpg"
            alt="写卡助手"
            draggable={false}
            className="pointer-events-none size-full object-cover"
          />
        </div>
      </div>

      <span className="pointer-events-none absolute -bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-primary/50 bg-[#1c161a]/95 px-2 py-[1px] text-[10px] font-semibold tracking-wide text-[#f3d7ad] shadow">
        写卡助手
      </span>
    </div>
  );
}
