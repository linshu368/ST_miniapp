'use client';

import { memo, useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { ChatMessage } from '@miniapp/shared';
import { suspendTelegramVerticalSwipes, useHaptic } from '@/lib/telegram';
import { createRailController, type RailController } from './chat-scroll-rail-controller';
import { RAIL_SLOTS } from './chat-scroll-rail-model';
import type { VirtualTurnMetricsHost } from './use-chat-virtualizer';

export interface ChatScrollRailProps {
  scrollRef: RefObject<HTMLDivElement>;
  contentRef: RefObject<HTMLDivElement>;
  /** 拖动时按需取某一轮的文字；用 ref 传，流式更新不让进度条跟着重渲染 */
  messagesRef: MutableRefObject<readonly ChatMessage[]>;
  loadEarlierRef: MutableRefObject<() => void>;
  /** 虚拟滚动轮次偏移与跳转能力（可选；传入后跳过 DOM 锚点全表扫描）。 */
  turnMetricsRef?: MutableRefObject<VirtualTurnMetricsHost>;
  /** 轮次集合变了才变（首轮、末轮、轮数），用来让位置重新测量 */
  turnsKey: string;
  firstId: string | undefined;
  hasMore: boolean;
  loadingEarlier: boolean;
  /** 编辑消息时不出现 */
  disabled: boolean;
}

/**
 * 对话进度条：左边缘一排刻度，滑动时出现。按住上下拖看每一轮，松手跳过去；
 * 往屏幕中间划开再松手就不跳。交互都在 controller 里直接改 DOM。
 */
export const ChatScrollRail = memo(function ChatScrollRail(props: ChatScrollRailProps) {
  const { scrollRef, contentRef, turnsKey, firstId, loadingEarlier, disabled } = props;
  const latest = useRef(props);
  latest.current = props;
  const { selection } = useHaptic();
  const hapticRef = useRef(selection);
  hapticRef.current = selection;

  const railRef = useRef<HTMLDivElement>(null);
  const marksRef = useRef<HTMLDivElement>(null);
  const capRef = useRef<HTMLDivElement>(null);
  const hitRef = useRef<HTMLDivElement>(null);
  const peekRef = useRef<HTMLDivElement>(null);
  const peekUserRef = useRef<HTMLDivElement>(null);
  const peekNoRef = useRef<HTMLSpanElement>(null);
  const peekReplyRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<RailController | null>(null);

  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    const el = {
      rail: railRef.current,
      marks: marksRef.current,
      cap: capRef.current,
      hit: hitRef.current,
      peek: peekRef.current,
      peekUser: peekUserRef.current,
      peekNo: peekNoRef.current,
      peekReply: peekReplyRef.current,
    };
    if (!scroller || !content || Object.values(el).some((node) => !node)) return;
    let restoreSwipes: (() => void) | null = null;
    const controller = createRailController(
      {
        scroller,
        content,
        messages: () => latest.current.messagesRef.current,
        hasMore: () => latest.current.hasMore,
        canLoadEarlier: () => latest.current.hasMore && !latest.current.loadingEarlier,
        loadEarlier: () => latest.current.loadEarlierRef.current(),
        haptic: () => hapticRef.current(),
        onVisible: (visible) => {
          restoreSwipes?.();
          restoreSwipes = visible ? suspendTelegramVerticalSwipes() : null;
        },
        virtualTurns: latest.current.turnMetricsRef
          ? {
              getMetrics: () =>
                latest.current.turnMetricsRef?.current.getMetrics() ?? { turns: [], tops: [] },
              jumpToTurn: (turnIndex) =>
                latest.current.turnMetricsRef?.current.jumpToTurn(turnIndex),
            }
          : undefined,
      },
      el as { [K in keyof typeof el]: NonNullable<(typeof el)[K]> }
    );
    controllerRef.current = controller;
    return () => {
      controller.destroy();
      restoreSwipes?.();
      controllerRef.current = null;
    };
  }, [scrollRef, contentRef]);

  useEffect(() => controllerRef.current?.markDirty(), [turnsKey]);
  useEffect(() => controllerRef.current?.setDisabled(disabled), [disabled]);
  useEffect(() => controllerRef.current?.earlierLoaded(), [firstId]);
  useEffect(() => {
    if (!loadingEarlier) controllerRef.current?.earlierSettled();
  }, [loadingEarlier]);

  return (
    <>
      <div ref={railRef} className="chat-rail" aria-hidden>
        <div ref={capRef} className="chat-rail-cap">
          <i />
          <i />
          <i />
        </div>
        <div ref={marksRef}>
          {Array.from({ length: RAIL_SLOTS }, (_, i) => (
            <div key={i} className="chat-rail-mk">
              <i />
            </div>
          ))}
        </div>
      </div>
      <div ref={hitRef} className="chat-rail-hit" aria-hidden />
      <div ref={peekRef} className="chat-rail-peek" aria-hidden>
        <div className="flex items-baseline gap-2">
          <div
            ref={peekUserRef}
            className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground data-[muted=true]:font-medium data-[muted=true]:text-muted-foreground"
          />
          <span ref={peekNoRef} className="flex-none text-[11px] text-muted-foreground" />
        </div>
        <div
          ref={peekReplyRef}
          className="mt-1 line-clamp-2 text-[12.5px] leading-[1.6] text-muted-foreground"
        />
      </div>
    </>
  );
});
