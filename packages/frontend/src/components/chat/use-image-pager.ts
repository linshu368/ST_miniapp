'use client';

import { useEffect, useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react';

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

function move(node: HTMLElement | null, transform: string, ms: number) {
  if (!node) return;
  node.style.transition = ms ? `transform ${ms}ms ${EASE}` : 'none';
  node.style.transform = transform;
}

function fade(node: HTMLElement | null, opacity: number, ms: number) {
  if (!node) return;
  node.style.transition = ms ? `opacity ${ms}ms ${EASE}` : 'none';
  node.style.opacity = String(opacity);
}

/**
 * 大图的手势：左右滑翻图、下滑关闭。拖动时直接改样式，不走重渲染。
 * 滑到头会弹回来，不会误关；只有一张图时横滑不归这里管（外层右滑关闭）。
 */
export function useImagePager(options: {
  currentId: string;
  previousId: string | undefined;
  nextId: string | undefined;
  onTurn: (id: string) => void;
  onClose: () => void;
  panelRef: RefObject<HTMLElement | null>;
  backdropRef: RefObject<HTMLElement | null>;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const latest = useRef(options);
  latest.current = options;
  const timer = useRef(0);
  const gesture = useRef({
    id: -1,
    x: 0,
    y: 0,
    axis: '' as '' | 'x' | 'y',
    samples: [] as { x: number; y: number; t: number }[],
  });

  // 换图后三张图的位置跟着变，位移要在同一帧归零，不然会闪一下
  useLayoutEffect(() => {
    window.clearTimeout(timer.current);
    move(trackRef.current, '', 0);
  }, [options.currentId]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const settleAfter = (ms: number, run: () => void) => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(run, still ? 0 : ms);
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    // 第二根手指不接管，免得图突然跳一下
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const { clientX: x, clientY: y, timeStamp: t } = event;
    gesture.current = { id: event.pointerId, x, y, axis: '', samples: [{ x, y, t }] };
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (g.id !== event.pointerId) return;
    const { previousId, nextId, panelRef, backdropRef } = latest.current;
    const dx = event.clientX - g.x;
    const dy = event.clientY - g.y;
    if (!g.axis) {
      // 判定距离和 useSwipeToClose 一致，两边不会同时接管
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (g.axis === 'x' && !previousId && !nextId) {
        g.id = -1;
        return;
      }
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    g.samples.push({ x: event.clientX, y: event.clientY, t: event.timeStamp });
    while (g.samples.length > 2 && event.timeStamp - g.samples[0]!.t > 100) g.samples.shift();
    if (g.axis === 'x') {
      const open = dx > 0 ? previousId : nextId;
      move(trackRef.current, `translate3d(${open ? dx : dx * 0.25}px, 0, 0)`, 0);
    } else {
      const down = Math.max(0, dy);
      move(panelRef.current, `translate3d(0, ${down}px, 0)`, 0);
      fade(backdropRef.current, 1 - Math.min(0.7, down / 500), 0);
    }
  };

  const onPointerEnd = (event: PointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (g.id !== event.pointerId) return;
    g.id = -1;
    if (!g.axis) return;
    const { previousId, nextId, onTurn, onClose, panelRef, backdropRef } = latest.current;
    const dx = event.clientX - g.x;
    const dy = event.clientY - g.y;
    const first = g.samples[0]!;
    const last = g.samples[g.samples.length - 1]!;
    const elapsed = Math.max(1, last.t - first.t);
    const cancelled = event.type === 'pointercancel';
    const passed = (distance: number, velocity: number, enough: number) =>
      !cancelled && (distance > enough || (distance > 12 && velocity > 0.4));

    if (g.axis === 'x') {
      const sign = dx < 0 ? -1 : 1;
      const target = dx < 0 ? nextId : previousId;
      const velocity = ((last.x - first.x) / elapsed) * sign;
      if (target && passed(Math.abs(dx), velocity, event.currentTarget.clientWidth * 0.25)) {
        move(trackRef.current, `translate3d(${sign * 100}%, 0, 0)`, 240);
        settleAfter(240, () => onTurn(target));
      } else move(trackRef.current, '', 240);
      return;
    }
    if (passed(dy, (last.y - first.y) / elapsed, 110)) {
      move(panelRef.current, 'translate3d(0, 100%, 0)', 220);
      fade(backdropRef.current, 0, 220);
      settleAfter(220, onClose);
    } else {
      move(panelRef.current, '', 240);
      fade(backdropRef.current, 1, 240);
    }
  };

  return {
    trackRef,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
    },
  };
}
