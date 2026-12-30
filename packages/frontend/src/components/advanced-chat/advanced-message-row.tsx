'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';

/** 屏幕上下各留这么多，提前把内容准备好 */
const NEARBY = '700px 0px';
const knownHeights = new Map<string, number>();
/** 重新画出来后，等文本规则和小网页跑完再放开高度 */
const RESTORE_MS = 1_000;

/** 编辑页的预览也用，间距才一样 */
export const MESSAGE_LIST_CLASS =
  'chat-scroll chat-readable chat-font-scaled chat-scroll-area min-h-0 flex-1 overflow-y-auto overscroll-contain px-[18px] pc:px-[max(18px,calc(50%-26rem))] pb-3 pt-1 [overflow-anchor:none]';
export const MESSAGE_ROW_CLASS = 'py-[11.5px]';

/**
 * 离屏幕远的消息只留一块同样高的空白（春水也会卸载）：作者的常驻面板不会叠在一起，也不会同时开着几十个小网页。
 * 行本身不能用 transform、contain、filter，否则作者 position:fixed 的面板贴不到屏幕上。
 */
export function AdvancedMessageRow({
  id,
  pinned,
  estimatedHeight,
  scrollRef,
  children,
}: {
  id: string;
  /** 最新的几条和正在编辑的，始终保留 */
  pinned: boolean;
  estimatedHeight: number;
  scrollRef: RefObject<HTMLDivElement>;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [nearby, setNearby] = useState(pinned);
  const mounted = nearby || pinned;
  const mountedRef = useRef(mounted);
  mountedRef.current = mounted;
  /** 刚重新画出来的内容头一瞬间很矮，页面会被浏览器往回收，玩家看的位置就跳走了：先撑着原来的高度 */
  const [heldHeight, setHeldHeight] = useState<number>();
  useEffect(() => {
    if (heldHeight === undefined) return;
    const timer = setTimeout(() => setHeldHeight(undefined), RESTORE_MS);
    return () => clearTimeout(timer);
  }, [heldHeight]);

  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        if (entry.isIntersecting && !mountedRef.current) setHeldHeight(knownHeights.get(id));
        setNearby(entry.isIntersecting);
      },
      { root: scrollRef.current, rootMargin: NEARBY }
    );
    observer.observe(row);
    return () => observer.disconnect();
  }, [id, scrollRef]);

  // 上方的消息变高变矮时补回差值，正在看的内容不动（Safari 没有自带的滚动锚定）
  const height = useRef<number | null>(null);
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    const settle = () => {
      const next = row.offsetHeight;
      const delta = next - (height.current ?? next);
      height.current = next;
      if (mounted) knownHeights.set(id, next);
      const viewport = scrollRef.current;
      if (!delta || !viewport) return;
      const bottomBefore = row.getBoundingClientRect().bottom - delta;
      if (bottomBefore <= viewport.getBoundingClientRect().top) viewport.scrollTop += delta;
    };
    settle();
    const observer = new ResizeObserver(settle);
    observer.observe(row);
    return () => observer.disconnect();
  }, [id, mounted, scrollRef]);

  return (
    <div
      ref={ref}
      data-message-row={id}
      className={MESSAGE_ROW_CLASS}
      style={
        mounted ? { minHeight: heldHeight } : { height: knownHeights.get(id) ?? estimatedHeight }
      }
    >
      {mounted ? children : null}
    </div>
  );
}
