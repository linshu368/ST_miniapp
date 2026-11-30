'use client';

import { useRef, type MouseEvent, type PointerEvent, type TouchEvent } from 'react';
import { useChatPureModeStore } from '@/stores/chat-pure-mode-store';

/** 点到这些就是在用控件，不算"点屏幕叫菜单"。 */
const INTERACTIVE =
  'button, a, input, textarea, select, summary, label, [role="button"], [role="link"], [contenteditable="true"]';
/** 手指移动超过这个距离就是在滑，不是点。 */
const TAP_SLOP_PX = 10;

function isTypingTarget(node: Element | null): node is HTMLElement {
  return node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement;
}

/**
 * 纯净模式下消息区的轻点/滑动：轻点空白或正文叫出/收起菜单，开始滑动就收起。
 * 按下时键盘还开着的那一下只负责收键盘，不叫菜单。
 */
export function usePureSummonTap(enabled: boolean) {
  const start = useRef<{ x: number; y: number; typing: boolean } | null>(null);

  const hide = () => {
    const store = useChatPureModeStore.getState();
    if (store.summoned) store.setSummoned(false);
  };

  return {
    onPointerDown: (event: PointerEvent) => {
      start.current = enabled
        ? {
            x: event.clientX,
            y: event.clientY,
            typing: isTypingTarget(document.activeElement),
          }
        : null;
    },
    onClick: (event: MouseEvent) => {
      const origin = start.current;
      start.current = null;
      if (!enabled || !origin) return;
      if (origin.typing) {
        const active = document.activeElement;
        if (isTypingTarget(active)) active.blur();
        return;
      }
      if (
        Math.abs(event.clientX - origin.x) > TAP_SLOP_PX ||
        Math.abs(event.clientY - origin.y) > TAP_SLOP_PX
      )
        return;
      if (event.target instanceof Element && event.target.closest(INTERACTIVE)) return;
      if (window.getSelection()?.toString()) return;
      const store = useChatPureModeStore.getState();
      store.setSummoned(!store.summoned);
    },
    onTouchMove: (event: TouchEvent) => {
      const origin = start.current;
      const touch = event.touches[0];
      if (!enabled || !origin || !touch) return;
      if (Math.abs(touch.clientY - origin.y) > TAP_SLOP_PX) hide();
    },
    onWheel: () => {
      if (enabled) hide();
    },
  };
}
