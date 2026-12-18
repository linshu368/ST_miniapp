'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MutableRefObject,
  type ReactNode,
  type RefObject,
} from 'react';
import type { ChatMessage } from '@miniapp/shared';
import { CHAT_HISTORY_SOFT_TRIM_TRIGGER } from '@/hooks/use-chat-history';
import { replyScale, useReplySizeStore } from '@/stores/reply-size-store';
import { getActiveVoiceOwnerId, subscribeActiveVoiceOwner } from './voice-playback';

/** 超过该可见条数才启用离屏脱水，短对话零额外观察器开销。 */
const DEHYDRATION_MIN_MESSAGES = 24;
/** 末尾热区始终保持挂载，覆盖打字、流式、重生成与快捷选项交互。 */
const PINNED_TAIL_COUNT = 10;
/** 上下各约 1.5~2 屏缓冲区，避免快速甩动滚动时露出空白。 */
const OBSERVER_ROOT_MARGIN = '1200px 0px';
const MIN_LOCKED_HEIGHT_PX = 36;
const WIDTH_CHANGE_THRESHOLD_PX = 8;

interface DehydrationOptions {
  scrollRef: RefObject<HTMLDivElement>;
  messages: readonly ChatMessage[];
  visibleCount: number;
  atBottom: boolean;
  editing: boolean;
  awaitingFirstToken: boolean;
  streamingMessageId?: string | null;
  editingMessageId?: string | null;
  onTrimHistory?: () => void;
}

export interface ChatOffscreenDehydration {
  shouldDehydrate: (key: string, index: number, message: ChatMessage) => boolean;
  lockedHeightOf: (key: string) => number | undefined;
  bindRow: (key: string, node: HTMLDivElement | null) => void;
}

/**
 * 高度锁定式离屏脱水（三端 TG / Web / Android 通用）：
 * - 仅用单个 IntersectionObserver + 共享 ResizeObserver，不引入虚拟滚动库；
 * - 仅对“已实测真实高度且离开缓冲区”的历史气泡卸载内部 DOM，退化为精确等高占位，
 *   保留外层 [data-chat-turn] 锚点，避免 iOS/Android 变高跳动并完全兼容 ChatScrollRail 与向上翻页保位；
 * - 末尾热区、流式、编辑中、正在播放语音的气泡严格豁免，永不脱水。
 */
export function useChatOffscreenDehydration({
  scrollRef,
  messages,
  visibleCount,
  atBottom,
  editing,
  awaitingFirstToken,
  streamingMessageId,
  editingMessageId,
  onTrimHistory,
}: DehydrationOptions): ChatOffscreenDehydration {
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
  const enabled =
    visibleCount > DEHYDRATION_MIN_MESSAGES && typeof IntersectionObserver !== 'undefined';

  const [offscreenKeys, setOffscreenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const offscreenRef = useRef<ReadonlySet<string>>(offscreenKeys);
  offscreenRef.current = offscreenKeys;

  const heightCacheRef = useRef(new Map<string, number>());
  const nodesRef = useRef(new Map<string, HTMLDivElement>());
  const intersectionRef = useRef<IntersectionObserver | null>(null);
  const resizeRef = useRef<ResizeObserver | null>(null);
  const streamingIdRef = useRef<string | null>(streamingMessageId ?? null);
  streamingIdRef.current = streamingMessageId ?? null;

  useScaleCachedHeightsOnLayoutChange(scrollRef, replySizeLevel, heightCacheRef);
  useRowObservers({
    enabled,
    scrollRef,
    nodesRef,
    heightCacheRef,
    offscreenRef,
    streamingIdRef,
    intersectionRef,
    resizeRef,
    setOffscreenKeys,
  });

  const bindRow = useCallback((key: string, node: HTMLDivElement | null) => {
    const previous = nodesRef.current.get(key);
    if (previous && previous !== node) {
      intersectionRef.current?.unobserve(previous);
      resizeRef.current?.unobserve(previous);
      nodesRef.current.delete(key);
    }
    if (!node) return;
    node.dataset.dehydrateKey = key;
    nodesRef.current.set(key, node);
    intersectionRef.current?.observe(node);
    resizeRef.current?.observe(node);
  }, []);

  const shouldDehydrate = useCallback(
    (key: string, index: number, message: ChatMessage): boolean => {
      if (!enabled) return false;
      if (index >= visibleCount - PINNED_TAIL_COUNT) return false;
      if (message.id === streamingMessageId || message.status === 'streaming') return false;
      if (message.id === editingMessageId) return false;
      if (message.id === activeVoiceMessageId) return false;
      if (!offscreenKeys.has(key)) return false;
      return (heightCacheRef.current.get(key) ?? 0) > 0;
    },
    [
      enabled,
      visibleCount,
      streamingMessageId,
      editingMessageId,
      activeVoiceMessageId,
      offscreenKeys,
    ]
  );

  const lockedHeightOf = useCallback((key: string) => heightCacheRef.current.get(key), []);

  return { shouldDehydrate, lockedHeightOf, bindRow };
}

function useRowObservers({
  enabled,
  scrollRef,
  nodesRef,
  heightCacheRef,
  offscreenRef,
  streamingIdRef,
  intersectionRef,
  resizeRef,
  setOffscreenKeys,
}: {
  enabled: boolean;
  scrollRef: RefObject<HTMLDivElement>;
  nodesRef: MutableRefObject<Map<string, HTMLDivElement>>;
  heightCacheRef: MutableRefObject<Map<string, number>>;
  offscreenRef: MutableRefObject<ReadonlySet<string>>;
  streamingIdRef: MutableRefObject<string | null>;
  intersectionRef: MutableRefObject<IntersectionObserver | null>;
  resizeRef: MutableRefObject<ResizeObserver | null>;
  setOffscreenKeys: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>;
}) {
  useEffect(() => {
    if (!enabled) {
      if (offscreenRef.current.size > 0) setOffscreenKeys(new Set());
      return;
    }
    const root = scrollRef.current;
    if (!root) return;

    const io = new IntersectionObserver(
      (entries) => {
        let changed = false;
        const next = new Set(offscreenRef.current);
        for (const entry of entries) {
          const el = entry.target as HTMLDivElement;
          const key = el.dataset.dehydrateKey;
          if (!key) continue;
          if (entry.isIntersecting) {
            if (next.delete(key)) changed = true;
          } else {
            const measured = Math.ceil(entry.boundingClientRect.height);
            if (measured > 0 && !next.has(key)) {
              heightCacheRef.current.set(key, measured);
              next.add(key);
              changed = true;
            }
          }
        }
        if (changed) setOffscreenKeys(next);
      },
      { root, rootMargin: OBSERVER_ROOT_MARGIN, threshold: 0 }
    );
    intersectionRef.current = io;

    const ro =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver((entries) => {
            const activeStreamId = streamingIdRef.current;
            for (const entry of entries) {
              const el = entry.target as HTMLDivElement;
              const key = el.dataset.dehydrateKey;
              if (!key || offscreenRef.current.has(key)) continue;
              // 流式消息每帧增高且位于末尾热区豁免脱水，跳过其高度缓存写入。
              if (
                activeStreamId &&
                (key === activeStreamId || key.startsWith(`${activeStreamId}:`))
              ) {
                continue;
              }
              // 读取 ResizeObserver 已计算好的盒尺寸，避免调用 el.offsetHeight 触发强制同步回流。
              const rawHeight = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
              const measured = Math.ceil(rawHeight);
              if (measured > 0) heightCacheRef.current.set(key, measured);
            }
          });
    resizeRef.current = ro;

    for (const node of nodesRef.current.values()) {
      io.observe(node);
      ro?.observe(node);
    }
    return () => {
      io.disconnect();
      ro?.disconnect();
      intersectionRef.current = null;
      resizeRef.current = null;
    };
  }, [
    enabled,
    scrollRef,
    nodesRef,
    heightCacheRef,
    offscreenRef,
    streamingIdRef,
    intersectionRef,
    resizeRef,
    setOffscreenKeys,
  ]);
}

/** 切字号或容器宽度明显变化时按比例缩放离屏占位高度，滚回视口后再由 ResizeObserver 精校。 */
function useScaleCachedHeightsOnLayoutChange(
  scrollRef: RefObject<HTMLDivElement>,
  replySizeLevel: number,
  heightCacheRef: MutableRefObject<Map<string, number>>
) {
  const prevLevelRef = useRef(replySizeLevel);
  useEffect(() => {
    const previous = prevLevelRef.current;
    prevLevelRef.current = replySizeLevel;
    if (previous === replySizeLevel) return;
    const ratio = replyScale(replySizeLevel) / replyScale(previous);
    if (!Number.isFinite(ratio) || ratio <= 0) return;
    for (const [key, height] of heightCacheRef.current) {
      heightCacheRef.current.set(key, Math.max(MIN_LOCKED_HEIGHT_PX, Math.round(height * ratio)));
    }
  }, [replySizeLevel, heightCacheRef]);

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
      const ratio = lastWidth / nextWidth;
      lastWidth = nextWidth;
      for (const [key, height] of heightCacheRef.current) {
        heightCacheRef.current.set(key, Math.max(MIN_LOCKED_HEIGHT_PX, Math.round(height * ratio)));
      }
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [scrollRef, heightCacheRef]);
}

/** 独立持有 ref 并在挂载/卸载时一次性绑定观察器，避免流式重渲染期间反复 unobserve/observe。 */
export function MessageRowSlot({
  rowKey,
  bindRow,
  dehydrated,
  lockedHeight,
  children,
}: {
  rowKey: string;
  bindRow: ChatOffscreenDehydration['bindRow'];
  dehydrated: boolean;
  lockedHeight: number | undefined;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    bindRow(rowKey, node);
    return () => bindRow(rowKey, null);
  }, [rowKey, bindRow]);

  return (
    <div ref={ref}>
      {dehydrated && lockedHeight ? (
        <div style={{ height: `${lockedHeight}px` }} aria-hidden />
      ) : (
        children
      )}
    </div>
  );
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
