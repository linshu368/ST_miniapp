'use client';

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cn } from '@/lib/utils';
import { usePlayerAssistantStore } from '@/stores/player-assistant-store';
import { PlayerAssistantAvatar } from './player-assistant-avatar';

const FAB_SIZE = 56;
const EDGE_MARGIN = 10;
const DOCK_HIDE_PX = 18;
const IDLE_DOCK_MS = 3500;
const STORAGE_POS_KEY = 'st_player_assistant_fab_pos_v1';
const STORAGE_BUBBLE_KEY = 'st_player_assistant_fab_bubble_seen_v1';

interface SavedFabPos {
  side: 'left' | 'right';
  yRatio: number;
}

function readSavedPos(): SavedFabPos {
  try {
    const raw = window.localStorage.getItem(STORAGE_POS_KEY);
    if (!raw) return { side: 'right', yRatio: 0.7 };
    const parsed = JSON.parse(raw) as Partial<SavedFabPos>;
    return {
      side: parsed.side === 'left' ? 'left' : 'right',
      yRatio:
        typeof parsed.yRatio === 'number' && Number.isFinite(parsed.yRatio)
          ? Math.min(0.84, Math.max(0.18, parsed.yRatio))
          : 0.7,
    };
  } catch {
    return { side: 'right', yRatio: 0.7 };
  }
}

function savePos(side: 'left' | 'right', y: number) {
  try {
    const h = Math.max(window.innerHeight, 1);
    window.localStorage.setItem(
      STORAGE_POS_KEY,
      JSON.stringify({ side, yRatio: Number((y / h).toFixed(4)) })
    );
  } catch {
    // 忽略无痕模式存储失败
  }
}

function clampY(y: number, vh: number): number {
  return Math.max(84, Math.min(vh - FAB_SIZE - 116, y));
}

function edgeX(side: 'left' | 'right', vw: number, docked: boolean): number {
  if (side === 'left') return docked ? -DOCK_HIDE_PX : EDGE_MARGIN;
  return docked ? vw - FAB_SIZE + DOCK_HIDE_PX : vw - FAB_SIZE - EDGE_MARGIN;
}

function useFabDragAndDock(onOpen: () => void) {
  const [mounted, setMounted] = useState(false);
  const [side, setSide] = useState<'left' | 'right'>('right');
  const [pos, setPos] = useState({ x: 300, y: 460 });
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

  const scheduleDock = (nextSide: 'left' | 'right', nextY: number) => {
    if (idleTimerRef.current) window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = window.setTimeout(() => {
      setDocked(true);
      setPos({ x: edgeX(nextSide, window.innerWidth, true), y: nextY });
    }, IDLE_DOCK_MS);
  };

  useEffect(() => {
    const saved = readSavedPos();
    const y = clampY(window.innerHeight * saved.yRatio, window.innerHeight);
    setSide(saved.side);
    setPos({ x: edgeX(saved.side, window.innerWidth, false), y });
    setMounted(true);

    try {
      if (!window.localStorage.getItem(STORAGE_BUBBLE_KEY)) {
        window.localStorage.setItem(STORAGE_BUBBLE_KEY, '1');
        setShowBubble(true);
        window.setTimeout(() => setShowBubble(false), 3200);
      }
    } catch {
      // 忽略存储异常
    }
    scheduleDock(saved.side, y);

    const onResize = () => {
      const vv = window.visualViewport;
      setKeyboardHidden(Boolean(vv && window.innerHeight - vv.height > 150));
      setPos((prev) => ({
        x: edgeX(readSavedPos().side, window.innerWidth, false),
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

/** 仅在发现大厅、对话列表与我的页面显示的 AI玩法助手悬浮球（聊天页严禁渲染）。 */
export function PlayerAssistantFab({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const fab = useFabDragAndDock(onOpen);
  const pageHidden = usePlayerAssistantStore((state) => state.fabHidden);
  if (!fab.mounted || open || fab.keyboardHidden || pageHidden) return null;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="打开AI玩法助手"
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
            fab.side === 'right' ? 'right-[62px]' : 'left-[62px]'
          )}
        >
          玩法有疑问？点我问 👋
        </div>
      ) : null}

      <div className="relative size-[56px] rounded-full bg-gradient-to-br from-[#f5dbb3] via-[#d7b082] to-[#966a3c] p-[2.5px] shadow-[0_8px_24px_rgba(0,0,0,0.42)]">
        <div className="size-full overflow-hidden rounded-full bg-[#211920]">
          <PlayerAssistantAvatar />
        </div>
      </div>

      <span className="pointer-events-none absolute -bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-primary/50 bg-[#1c161a]/95 px-2 py-[1px] text-[10px] font-semibold tracking-wide text-[#f3d7ad] shadow">
        AI玩法助手
      </span>
    </div>
  );
}
