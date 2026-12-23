'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MutableRefObject,
  type RefObject,
} from 'react';
import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
  type VirtualItem,
} from '@tanstack/react-virtual';
import type { ChatMessage } from '@miniapp/shared';
import { CHAT_HISTORY_SOFT_TRIM_TRIGGER } from '@/hooks/use-chat-history';
import { useReplySizeStore } from '@/stores/reply-size-store';
import { getActiveVoiceOwnerId, subscribeActiveVoiceOwner } from './voice-playback';

const OVERSCAN_COUNT = 3;
const WIDTH_CHANGE_THRESHOLD_PX = 8;
const INITIAL_VIEWPORT_RECT = { width: 375, height: 800 } as const;
const FALLBACK_TAIL_COUNT = 16;

export interface VirtualTurnMetricsHost {
  getMetrics: () => { turns: number[]; tops: number[] };
  jumpToTurn: (turnIndex: number) => void;
}

export interface ChatVirtualRow {
  index: number;
  key: string;
  start: number;
  fallback: boolean;
}

export interface ChatVirtualizerResult {
  listRef: RefObject<HTMLDivElement>;
  rows: ChatVirtualRow[];
  totalSize: number;
  isFallback: boolean;
  measureElement: (node: Element | null) => void;
  turnMetricsRef: MutableRefObject<VirtualTurnMetricsHost>;
}

interface ChatVirtualizerOptions {
  scrollRef: RefObject<HTMLDivElement>;
  messages: readonly ChatMessage[];
  visibleMessages: readonly ChatMessage[];
  atBottom: boolean;
  stickToBottomRef: MutableRefObject<boolean>;
  hasMore: boolean;
  editing: boolean;
  awaitingFirstToken: boolean;
  streamingMessageId?: string | null;
  editingMessageId?: string | null;
  onTrimHistory?: () => void;
}

/** 按角色与正文长度估算初始行高，减少向上翻页 50 条历史时未挂载行的偏移误差。 */
function estimateMessageHeight(message: ChatMessage | undefined): number {
  if (!message) return 140;
  const chars = message.content.length;
  if (message.role === 'user') {
    return Math.min(480, Math.max(76, 56 + Math.ceil(chars / 18) * 24));
  }
  return Math.min(1800, Math.max(140, 96 + Math.ceil(chars / 22) * 27));
}

function collectPinnedIndexes(
  visibleMessages: readonly ChatMessage[],
  streamingMessageId: string | null | undefined,
  editingMessageId: string | null | undefined,
  activeVoiceMessageId: string | null
): number[] {
  const count = visibleMessages.length;
  if (count === 0) return [];
  const pinned: number[] = [count - 1];
  for (let index = 0; index < count; index += 1) {
    const message = visibleMessages[index]!;
    if (
      message.id === streamingMessageId ||
      message.status === 'streaming' ||
      message.id === editingMessageId ||
      message.id === activeVoiceMessageId
    ) {
      if (index !== count - 1) pinned.push(index);
    }
  }
  return pinned;
}

/**
 * 基于 @tanstack/react-virtual 的可见区域虚拟滚动（Telegram / Web / Android 三端通用）：
 * - 仅挂载可视区 + 少量 overscan + 豁免行（流式 / 编辑 / 播音 / 末条），DOM 节点恒定 O(1)；
 * - 向上翻页新插入的离屏历史行按估算高度计入总高度，0 瞬时 DOM 挂载；
 * - 非贴底浏览时开启 TanStack 内置上方变高补偿，贴底流式阶段交给统一滚底调度；
 * - 向 ChatScrollRail 提供无 DOM 查询、零回流的轮次偏移读取与跳转能力。
 */
export function useChatVirtualizer({
  scrollRef,
  messages,
  visibleMessages,
  atBottom,
  stickToBottomRef,
  hasMore,
  editing,
  awaitingFirstToken,
  streamingMessageId,
  editingMessageId,
  onTrimHistory,
}: ChatVirtualizerOptions): ChatVirtualizerResult {
  useSoftTrimAtBottom({
    messages,
    atBottom,
    editing,
    awaitingFirstToken,
    streamingMessageId,
    onTrimHistory,
  });

  const activeVoiceMessageId = useSyncExternalStore(
    subscribeActiveVoiceOwner,
    getActiveVoiceOwnerId,
    () => null
  );
  const replySizeLevel = useReplySizeStore((state) => state.level);
  const listRef = useRef<HTMLDivElement>(null);
  const visibleRef = useRef(visibleMessages);
  visibleRef.current = visibleMessages;

  const pinnedRef = useRef<number[]>([]);
  pinnedRef.current = collectPinnedIndexes(
    visibleMessages,
    streamingMessageId,
    editingMessageId,
    activeVoiceMessageId
  );

  const getScrollElement = useCallback(() => scrollRef.current, [scrollRef]);
  const getItemKey = useCallback((index: number) => {
    const message = visibleRef.current[index];
    return message ? `${message.id}:${message.revision}` : index;
  }, []);
  const estimateSize = useCallback(
    (index: number) => estimateMessageHeight(visibleRef.current[index]),
    []
  );
  const rangeExtractor = useCallback((range: Range): number[] => {
    const base = defaultRangeExtractor(range);
    const pinned = pinnedRef.current;
    if (pinned.length === 0) return base;
    const merged = new Set(base);
    for (const index of pinned) {
      if (index >= 0 && index < range.count) merged.add(index);
    }
    return [...merged].sort((a, b) => a - b);
  }, []);

  // 仅在 hasMore 变化时测一次列表起始偏移，避免在 render 或滚动热路径中读取 offsetTop 引发同步回流。
  const [scrollMargin, setScrollMargin] = useState(() => (hasMore ? 40 : 0));
  useLayoutEffect(() => {
    const measured = listRef.current?.offsetTop;
    const next = typeof measured === 'number' && measured > 0 ? measured : hasMore ? 40 : 0;
    setScrollMargin((previous) => (previous === next ? previous : next));
  }, [hasMore]);

  const virtualizer = useVirtualizer({
    count: visibleMessages.length,
    getScrollElement,
    getItemKey,
    estimateSize,
    rangeExtractor,
    overscan: OVERSCAN_COUNT,
    scrollMargin,
    initialRect: INITIAL_VIEWPORT_RECT,
  });

  // 非贴底向上阅读历史时，若视口上方刚滚入的气泡实测高度变化，自动补偿 scrollTop 避免画面跳动；
  // 贴底流式跟随时交由 useChatMessageScroll 统一贴底，不互相打架。
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) => {
    if (stickToBottomRef.current) return false;
    const offset = instance.scrollOffset ?? 0;
    // 刚画好的图加在这条回复最下面：正在读这条时上面的字不能动，整条都滚过去了才补偿。
    const imageAdded = instance.elementsCache.get(item.key)?.querySelector('[data-image-added]');
    return imageAdded ? item.end <= offset : item.start < offset;
  };

  useRemeasureOnLayoutChange(scrollRef, replySizeLevel, virtualizer.measure);

  const virtualizerRef = useRef(virtualizer);
  virtualizerRef.current = virtualizer;
  const turnMetricsRef = useRef<VirtualTurnMetricsHost>({
    getMetrics: () => computeVirtualTurnMetrics(visibleRef.current, virtualizerRef.current),
    jumpToTurn: (turnIndex) => {
      const targetIndex = visibleRef.current.findIndex(
        (message) => message.turn_index === turnIndex
      );
      if (targetIndex < 0) return;
      virtualizerRef.current.scrollToIndex(targetIndex, { align: 'start', behavior: 'auto' });
    },
  });

  const virtualItems = virtualizer.getVirtualItems();
  const isFallback = virtualItems.length === 0 && visibleMessages.length > 0;
  const rows: ChatVirtualRow[] = isFallback
    ? buildFallbackRows(visibleMessages)
    : toVirtualRows(virtualItems, visibleMessages, virtualizer.options.scrollMargin);

  return {
    listRef,
    rows,
    totalSize: virtualizer.getTotalSize(),
    isFallback,
    measureElement: virtualizer.measureElement,
    turnMetricsRef,
  };
}

function toVirtualRows(
  items: readonly VirtualItem[],
  visibleMessages: readonly ChatMessage[],
  scrollMargin: number
): ChatVirtualRow[] {
  const rows: ChatVirtualRow[] = [];
  for (const item of items) {
    const message = visibleMessages[item.index];
    if (!message) continue;
    rows.push({
      index: item.index,
      key: `${message.id}:${message.revision}`,
      start: Math.max(0, item.start - scrollMargin),
      fallback: false,
    });
  }
  return rows;
}

function buildFallbackRows(visibleMessages: readonly ChatMessage[]): ChatVirtualRow[] {
  const start = Math.max(0, visibleMessages.length - FALLBACK_TAIL_COUNT);
  const rows: ChatVirtualRow[] = [];
  for (let index = start; index < visibleMessages.length; index += 1) {
    const message = visibleMessages[index]!;
    rows.push({
      index,
      key: `${message.id}:${message.revision}`,
      start: 0,
      fallback: true,
    });
  }
  return rows;
}

function computeVirtualTurnMetrics(
  visibleMessages: readonly ChatMessage[],
  virtualizer: {
    measurementsCache: ReadonlyArray<{ start: number }>;
    options: { scrollMargin: number };
  }
): { turns: number[]; tops: number[] } {
  const turns: number[] = [];
  const tops: number[] = [];
  const headerOffset = virtualizer.options.scrollMargin;
  const cache = virtualizer.measurementsCache;
  let previousTurn = -1;
  for (let index = 0; index < visibleMessages.length; index += 1) {
    const turn = visibleMessages[index]!.turn_index;
    if (turn === previousTurn) continue;
    previousTurn = turn;
    turns.push(turn);
    const cachedStart = cache[index]?.start;
    const relativeTop =
      cachedStart !== undefined ? Math.max(0, cachedStart - virtualizer.options.scrollMargin) : 0;
    tops.push(headerOffset + relativeTop);
  }
  return { turns, tops };
}

/** 切字号或容器宽度明显变化时触发虚拟列表重测高度，保证占位与真实高度一致。 */
function useRemeasureOnLayoutChange(
  scrollRef: RefObject<HTMLDivElement>,
  replySizeLevel: number,
  measure: () => void
) {
  const prevLevelRef = useRef(replySizeLevel);
  const measureRef = useRef(measure);
  measureRef.current = measure;

  useEffect(() => {
    if (prevLevelRef.current === replySizeLevel) return;
    prevLevelRef.current = replySizeLevel;
    measureRef.current();
  }, [replySizeLevel]);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || typeof ResizeObserver === 'undefined') return;
    let lastWidth = scroller.clientWidth;
    const observer = new ResizeObserver(() => {
      const nextWidth = scroller.clientWidth;
      if (lastWidth <= 0 || nextWidth <= 0) {
        lastWidth = nextWidth;
        return;
      }
      if (Math.abs(nextWidth - lastWidth) <= WIDTH_CHANGE_THRESHOLD_PX) return;
      lastWidth = nextWidth;
      measureRef.current();
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [scrollRef]);
}

/** 仅在贴底且非流式/非编辑空闲态触发超长历史软裁剪，避免上翻阅读时打断。 */
export function useSoftTrimAtBottom({
  messages,
  atBottom,
  editing,
  awaitingFirstToken,
  streamingMessageId,
  onTrimHistory,
}: {
  messages: readonly ChatMessage[];
  atBottom: boolean;
  editing: boolean;
  awaitingFirstToken: boolean;
  streamingMessageId?: string | null;
  onTrimHistory?: () => void;
}) {
  useEffect(() => {
    if (
      !onTrimHistory ||
      !atBottom ||
      editing ||
      awaitingFirstToken ||
      streamingMessageId ||
      messages.length <= CHAT_HISTORY_SOFT_TRIM_TRIGGER
    ) {
      return;
    }
    if (messages.some((message) => message.status === 'streaming')) return;
    onTrimHistory();
  }, [onTrimHistory, atBottom, editing, awaitingFirstToken, streamingMessageId, messages]);
}
