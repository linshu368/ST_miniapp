'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type MutableRefObject,
  type TouchEvent,
  type WheelEvent,
} from 'react';
import type { ChatMessage } from '@miniapp/shared';
import { messageThinkingKey, type MessageThinkingMap } from '@/lib/chat-thinking';
import { useReplySizeStore } from '@/stores/reply-size-store';

const STICK_TO_BOTTOM_THRESHOLD_PX = 120;
const EARLIER_PAGE_EDGE_PX = 24;
const EARLIER_SWIPE_PX = 24;
const SCROLL_INTENT_MS = 1_000;

export function useChatMessageScroll({
  messages,
  hasMore,
  loadingEarlier,
  onLoadEarlier,
  awaitingFirstToken,
  thinkingByMessage,
  onEditingChange,
  followLimit,
}: {
  messages: ChatMessage[];
  hasMore: boolean;
  loadingEarlier: boolean;
  onLoadEarlier: () => void;
  awaitingFirstToken: boolean;
  thinkingByMessage?: MessageThinkingMap;
  onEditingChange?: (editing: boolean) => void;
  /** 自动往下跟最多跟到哪里；null 或不传 = 跟到最底。只拦往下，不会往回拉 */
  followLimit?: (viewport: HTMLElement) => number | null;
}) {
  const editingRef = useRef(false);
  const [editing, setEditing] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const programmaticScrollRef = useRef(false);
  const [showLatestJump, setShowLatestJump] = useState(false);
  const [hasUnseenReply, setHasUnseenReply] = useState(false);
  const bottomScroll = useScrollToBottomScheduler(
    scrollRef,
    stickToBottomRef,
    lastScrollTopRef,
    programmaticScrollRef,
    setShowLatestJump,
    followLimit
  );

  const syncScrollPosition = useScrollPositionSync({
    scrollRef,
    editingRef,
    stickToBottomRef,
    lastScrollTopRef,
    programmaticScrollRef,
    bottomScroll,
    setShowLatestJump,
    setHasUnseenReply,
  });

  const handleEditingChange = useCallback(
    (nextEditing: boolean) => {
      editingRef.current = nextEditing;
      setEditing(nextEditing);
      if (nextEditing) stickToBottomRef.current = false;
      else syncScrollPosition();
      onEditingChange?.(nextEditing);
    },
    [onEditingChange, syncScrollPosition]
  );

  const earlierPage = useEarlierPageScroll({
    scrollRef,
    stickToBottomRef,
    firstId: messages[0]?.id,
    hasMore,
    loadingEarlier,
    onLoadEarlier,
    syncScrollPosition,
  });

  const last = messages.at(-1);
  const thinkingLength = last ? (thinkingByMessage?.[messageThinkingKey(last)]?.length ?? 0) : 0;
  // 流式期间正文长度每帧都在变，把它放进依赖里才能跟着往下滚
  const tail = `${last?.id ?? ''}:${last?.content.length ?? 0}:${thinkingLength}:${awaitingFirstToken}`;
  const assistantUpdate =
    last?.role === 'assistant'
      ? `${last.id}:${last.revision}:${last.content.length}:${thinkingLength}:${last.status}`
      : null;
  // 「有新回复」只认有结果：回复从进行中（等首字、正在出字）变成结束（出完、失败、中断）。
  // 出字过程中不提醒，免得用户刚往上翻就被叫回去。
  const replyPending =
    awaitingFirstToken || (last?.role === 'assistant' && last.status === 'streaming');
  const wasPending = useRef(replyPending);

  useEffect(() => {
    const finished = wasPending.current && !replyPending;
    wasPending.current = replyPending;
    if (finished && !stickToBottomRef.current) setHasUnseenReply(true);
  }, [replyPending]);

  useEffect(() => {
    bottomScroll.schedule();
  }, [tail, assistantUpdate, bottomScroll]);

  const returnToLatest = () => {
    if (!scrollRef.current) return;
    earlierPage.clearAnchor();
    stickToBottomRef.current = true;
    setShowLatestJump(false);
    setHasUnseenReply(false);
    bottomScroll.scrollNow();
    bottomScroll.schedule();
  };

  useStickToBottomResize(scrollRef, contentRef, bottomScroll.schedule);
  useKeepReadingPlace(scrollRef, contentRef, stickToBottomRef);
  return {
    editing,
    handleEditingChange,
    scrollRef,
    contentRef,
    stickToBottomRef,
    ...earlierPage,
    last,
    showLatestJump,
    hasUnseenReply,
    returnToLatest,
    absorbShrink: useAbsorbShrink(scrollRef, stickToBottomRef, lastScrollTopRef),
  };
}

/**
 * 内容瞬间变矮（等待气泡撤掉、新回复还没画出来）时浏览器会把滚动位置往回收，紧接着内容又变高。
 * 收完仍在最底部，说明不是玩家往上翻：记下新位置，随后的滚动事件就不会误判。要在提交后、绘制前调用。
 */
function useAbsorbShrink(
  scrollRef: RefObject<HTMLDivElement>,
  stickToBottomRef: MutableRefObject<boolean>,
  lastScrollTopRef: MutableRefObject<number>
) {
  return useCallback(() => {
    const node = scrollRef.current;
    if (!node || !stickToBottomRef.current) return;
    const bottom = node.scrollHeight - node.clientHeight;
    if (node.scrollTop < lastScrollTopRef.current && bottom - node.scrollTop < 2)
      lastScrollTopRef.current = node.scrollTop;
  }, [scrollRef, stickToBottomRef, lastScrollTopRef]);
}

/** 统一根据 scrollTop 变化与在途滚底 rAF 同步贴底状态，避免内容刚增高时误判用户手动上翻。 */
function useScrollPositionSync({
  scrollRef,
  editingRef,
  stickToBottomRef,
  lastScrollTopRef,
  programmaticScrollRef,
  bottomScroll,
  setShowLatestJump,
  setHasUnseenReply,
}: {
  scrollRef: RefObject<HTMLDivElement>;
  editingRef: MutableRefObject<boolean>;
  stickToBottomRef: MutableRefObject<boolean>;
  lastScrollTopRef: MutableRefObject<number>;
  programmaticScrollRef: MutableRefObject<boolean>;
  bottomScroll: ReturnType<typeof useScrollToBottomScheduler>;
  setShowLatestJump: (show: boolean) => void;
  setHasUnseenReply: (hasUnseen: boolean) => void;
}) {
  return useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    const currentTop = node.scrollTop;
    const scrolledUp = currentTop < lastScrollTopRef.current - 2;
    lastScrollTopRef.current = currentTop;

    if (programmaticScrollRef.current && !scrolledUp) {
      programmaticScrollRef.current = false;
      return;
    }
    programmaticScrollRef.current = false;

    if (stickToBottomRef.current && bottomScroll.pendingRef.current !== null && !scrolledUp) {
      return;
    }

    const distanceToBottom = node.scrollHeight - currentTop - node.clientHeight;
    const atBottom = distanceToBottom <= STICK_TO_BOTTOM_THRESHOLD_PX;
    if (scrolledUp && !atBottom) bottomScroll.cancel();
    stickToBottomRef.current = atBottom && !editingRef.current;
    setShowLatestJump(!atBottom);
    if (atBottom) setHasUnseenReply(false);
  }, [
    scrollRef,
    editingRef,
    stickToBottomRef,
    lastScrollTopRef,
    programmaticScrollRef,
    bottomScroll,
    setShowLatestJump,
    setHasUnseenReply,
  ]);
}

/** 合并流式更新与 ResizeObserver 的滚底调度到同一帧，减少重复同步 scrollHeight 读取。 */
function useScrollToBottomScheduler(
  scrollRef: RefObject<HTMLDivElement>,
  stickToBottomRef: MutableRefObject<boolean>,
  lastScrollTopRef: MutableRefObject<number>,
  programmaticScrollRef: MutableRefObject<boolean>,
  setShowLatestJump: (show: boolean) => void,
  followLimit?: (viewport: HTMLElement) => number | null
) {
  const scrollFrameRef = useRef<number | null>(null);
  const scrollNow = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    const bottom = Math.max(0, node.scrollHeight - node.clientHeight);
    const limit = followLimit?.(node) ?? bottom;
    const maxScrollTop = limit < bottom ? Math.max(limit, node.scrollTop) : bottom;
    if (bottom - maxScrollTop > STICK_TO_BOTTOM_THRESHOLD_PX) setShowLatestJump(true);
    if (Math.abs(node.scrollTop - maxScrollTop) < 1) {
      lastScrollTopRef.current = node.scrollTop;
      return;
    }
    programmaticScrollRef.current = true;
    node.scrollTop = maxScrollTop;
    lastScrollTopRef.current = node.scrollTop;
  }, [scrollRef, lastScrollTopRef, programmaticScrollRef, setShowLatestJump, followLimit]);

  const schedule = useCallback(() => {
    if (!stickToBottomRef.current || scrollFrameRef.current !== null) return;
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      if (!stickToBottomRef.current) return;
      scrollNow();
    });
  }, [stickToBottomRef, scrollNow]);

  const cancel = useCallback(() => {
    if (scrollFrameRef.current !== null) {
      window.cancelAnimationFrame(scrollFrameRef.current);
      scrollFrameRef.current = null;
    }
  }, []);

  useEffect(() => cancel, [cancel]);

  return useMemo(
    () => ({ schedule, scrollNow, cancel, pendingRef: scrollFrameRef }),
    [schedule, scrollNow, cancel]
  );
}

function useEarlierPageScroll({
  scrollRef,
  stickToBottomRef,
  firstId,
  hasMore,
  loadingEarlier,
  onLoadEarlier,
  syncScrollPosition,
}: {
  scrollRef: RefObject<HTMLDivElement>;
  stickToBottomRef: MutableRefObject<boolean>;
  firstId: string | undefined;
  hasMore: boolean;
  loadingEarlier: boolean;
  onLoadEarlier: () => void;
  syncScrollPosition: () => void;
}) {
  const anchor = useRef<{ firstId: string; height: number; top: number } | null>(null);
  const intentUntil = useRef(0);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const lastWheelAt = useRef(-Infinity);

  const loadEarlier = () => {
    const node = scrollRef.current;
    if (!node || !firstId || !hasMore || loadingEarlier || anchor.current) return;
    anchor.current = { firstId, height: node.scrollHeight, top: node.scrollTop };
    intentUntil.current = 0;
    touchStart.current = null;
    stickToBottomRef.current = false;
    onLoadEarlier();
  };

  const loadNearTop = () => {
    const node = scrollRef.current;
    if (node && node.scrollTop <= EARLIER_PAGE_EDGE_PX && performance.now() < intentUntil.current)
      loadEarlier();
  };

  const handleScroll = () => {
    const node = scrollRef.current;
    if (node && anchor.current) anchor.current.top = node.scrollTop;
    syncScrollPosition();
    loadNearTop();
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    const now = performance.now();
    if (event.deltaY < 0) {
      if (now - lastWheelAt.current > 200) intentUntil.current = now + SCROLL_INTENT_MS;
      else if (now < intentUntil.current) intentUntil.current = now + SCROLL_INTENT_MS;
      loadNearTop();
    } else {
      intentUntil.current = 0;
    }
    lastWheelAt.current = now;
  };

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const point = event.touches.length === 1 ? event.touches[0] : undefined;
    touchStart.current = point ? { x: point.clientX, y: point.clientY } : null;
    intentUntil.current = 0;
  };

  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchStart.current;
    const point = event.touches.length === 1 ? event.touches[0] : undefined;
    if (!start || !point) return;
    const dy = point.clientY - start.y;
    // The gesture also works when a short first page has no scrollable overflow.
    intentUntil.current =
      dy >= EARLIER_SWIPE_PX && dy > Math.abs(point.clientX - start.x)
        ? performance.now() + SCROLL_INTENT_MS
        : 0;
    loadNearTop();
  };

  // Preserve the reading position after prepend without treating the adjustment as intent.
  useLayoutEffect(() => {
    const node = scrollRef.current;
    const previous = anchor.current;
    if (!node || !previous) return;
    if (firstId !== previous.firstId) {
      node.scrollTop = previous.top + node.scrollHeight - previous.height;
      anchor.current = null;
      syncScrollPosition();
    } else if (!loadingEarlier) {
      anchor.current = null;
    }
  }, [firstId, loadingEarlier, scrollRef, syncScrollPosition]);

  return {
    clearAnchor: () => {
      anchor.current = null;
      intentUntil.current = 0;
      touchStart.current = null;
    },
    loadEarlier,
    handleScroll,
    handleWheel,
    handleTouchStart,
    handleTouchMove,
  };
}

function useStickToBottomResize(
  scrollRef: RefObject<HTMLDivElement>,
  contentRef: RefObject<HTMLDivElement>,
  scheduleScrollToBottom: () => void
) {
  /**
   * 键盘弹起会让消息区变矮，浏览器保留 scrollTop，最新那条就被推到折线以下。
   * 只在用户本来就贴着底部时补一次，正在翻历史的人不该被拽回去。
   */
  useEffect(() => {
    const node = scrollRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      scheduleScrollToBottom();
    });
    observer.observe(node);
    if (contentRef.current) observer.observe(contentRef.current);
    return () => observer.disconnect();
  }, [contentRef, scrollRef, scheduleScrollToBottom]);
}

/**
 * 改字号时正在读的那一段留在原位。
 * 订阅在状态改变的瞬间触发，这时页面还是旧字号，先记下位置；新字号排好后再补回差值。
 * 本来贴着底部的不用管，上面的 ResizeObserver 会继续贴底。
 */
function useKeepReadingPlace(
  scrollRef: RefObject<HTMLDivElement>,
  contentRef: RefObject<HTMLDivElement>,
  stickToBottomRef: MutableRefObject<boolean>
) {
  const level = useReplySizeStore((state) => state.level);
  const anchorRef = useRef<{ node: Element; top: number } | null>(null);
  useEffect(
    () =>
      useReplySizeStore.subscribe((state, previous) => {
        if (state.level === previous.level) return;
        const viewport = scrollRef.current;
        const content = contentRef.current;
        if (!viewport || !content || stickToBottomRef.current) {
          anchorRef.current = null;
          return;
        }
        const top = viewport.getBoundingClientRect().top;
        const node = [
          ...content.querySelectorAll('.chat-markdown p, .chat-markdown li, [data-user-text]'),
        ].find((element) => element.getBoundingClientRect().bottom > top + 8);
        anchorRef.current = node ? { node, top: node.getBoundingClientRect().top } : null;
      }),
    [contentRef, scrollRef, stickToBottomRef]
  );
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const viewport = scrollRef.current;
    anchorRef.current = null;
    if (!anchor || !viewport || !anchor.node.isConnected) return;
    viewport.scrollTop += anchor.node.getBoundingClientRect().top - anchor.top;
  }, [level, scrollRef]);
}
